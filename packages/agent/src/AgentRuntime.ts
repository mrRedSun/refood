import { OpenAiLanguageModel } from "@effect/ai-openai-compat"
import {
  AgentEvent,
  type AgentFailure,
  type ChatCard,
  ChatMessage,
  type ChatThreadId,
  ChatThreadStore,
  type ChatViewer,
  clipText,
  DishPhotos,
  HouseholdContextSource,
  type Locale,
  type ProposedAction,
  type RecipeId,
  type RecipeImage,
  type RecipeRevisionId,
  ToolCard
} from "@refood/domain"
import { type McpTools as McpToolsService, McpTools, type Session, type ToolDefinition } from "@refood/mcp-server"
import {
  Context,
  Data,
  DateTime,
  Duration,
  Effect,
  FiberSet,
  Layer,
  Option,
  Queue,
  Result,
  Schema,
  type Scope,
  Stream
} from "effect"
import { AiError, LanguageModel, Prompt, type Response, Tool, Toolkit } from "effect/ai"
import { cardEvent, makeTurnCards } from "./Cards.ts"
import { diagnose } from "./Diagnosis.ts"
import { statesNote } from "./Guard.ts"
import { withModelSession } from "./ModelProvider.ts"
import { assemblePrompt, quoteImported, type TurnMark } from "./PromptAssembly.ts"
import { createProblems, readSuggestion, suggestTool, suggestToolName } from "./Suggestion.ts"

export interface TurnLimits {
  /** The most model calls in one turn. */
  readonly maxSteps: number
  /** The most tool calls in one turn, however many each model call asks for. */
  readonly maxToolCalls: number
  /** Tokens, input and output over all steps, after which no further step starts. */
  readonly maxTokens: number
  /** Output tokens of one model call, reasoning included. */
  readonly maxOutputTokens: number
  /** The whole turn. It stays well under the 30 minutes after which a checkpoint counts as abandoned. */
  readonly turnTimeout: Duration.Duration
  /** One model call. */
  readonly stepTimeout: Duration.Duration
  /** One tool or storage call. */
  readonly toolTimeout: Duration.Duration
  readonly historyMessages: number
}

export const defaultTurnLimits: TurnLimits = {
  maxSteps: 8,
  maxToolCalls: 24,
  maxTokens: 200_000,
  // Three complete Recipes in one answer, and the model's reasoning.
  maxOutputTokens: 16_000,
  turnTimeout: Duration.minutes(5),
  stepTimeout: Duration.minutes(3),
  toolTimeout: Duration.seconds(60),
  historyMessages: 20
}

export interface TurnRequest {
  readonly viewer: ChatViewer
  readonly threadId: ChatThreadId
  /** The Member's own words. Anything else goes in `imported`. */
  readonly message: string
  readonly locale: Locale
  /** Imported content the turn starts with, such as the Recipe a Member asks about. */
  readonly imported?: readonly string[]
}

/** Ends a turn early. It stays inside the runtime, which turns it into the `Failed` element. */
class TurnStopped extends Data.TaggedError("TurnStopped")<{
  readonly reason: AgentFailure
  /** For the log only: codes and counts, never what was said or read. */
  readonly detail: string
}> {}

const stop = (reason: AgentFailure, detail: string) => new TurnStopped({ reason, detail })

type Outcome = "succeeded" | "failed" | "refused"

interface ToolAnswer {
  readonly outcome: Outcome
  readonly result: string
}

type Emit = (event: AgentEvent) => Effect.Effect<void>

/** How long a finished answer waits for photos still being looked for. */
const photoPatience = "20 seconds"

/** A Recipe the chef saved, whose photo is added once the turn's writes are done. */
interface SavedPhoto {
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly photo: Option.Option<RecipeImage>
}

const notShown = (problems: readonly string[]) =>
  clip(`Not shown. Correct these and call again: ${problems.join(" ")}`, maxToolResult)

/** The arguments of a suggestion once they have all arrived: an object that parses is complete. */
const completeArguments = (text: string): Option.Option<unknown> =>
  text.trimEnd().endsWith("}") ? Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(text) : Option.none()

/** What a turn has said and shown, and whether it has held imported content. A mark is never removed. */
const turnState = () => {
  let reply = ""
  let mark: TurnMark = "unmarked"
  return {
    cards: makeTurnCards(),
    mark: (): TurnMark => mark,
    markImported: () => {
      mark = "marked"
    },
    say: (text: string) => {
      reply += text
    },
    /** The reply so far, handed over once. */
    takeReply: () => {
      const said = reply
      reply = ""
      return said
    }
  }
}

/** The longest tool result a model reads, and the longest reply the thread keeps. */
const maxToolResult = 40_000
const maxReply = 20_000

const clip = (text: string, limit: number): string => clipText(text, limit, { measure: "utf16", ellipsis: "…" })

const notStated =
  "Refused. A KitchenNote must copy, word for word, a whole sentence of the Member's own message in this turn, without the words that ask you to remember it. Nothing was saved."

const isInput = Schema.is(Schema.Record(Schema.String, Schema.Json))

/** What `update_kitchen_notes` may do without a new text to check: remove a note. */
const isNoteRemoval = Schema.is(Schema.Struct({ change: Schema.TaggedStruct("Remove", {}) }))
const isNoteText = Schema.is(Schema.Struct({ change: Schema.Struct({ text: Schema.String }) }))

/** The refusal `mcp-server` answers with in a marked turn. */
const isMarkedRefusal = Schema.is(Schema.Struct({ error: Schema.Literal("TaintedTurnToolRefused") }))

const isToolError = Schema.is(Schema.Struct({ error: Schema.String }))

/** A tool call that did not work, by the tool and the tag of its error. */
const logToolFailure = (tool: string, error: string) => Effect.logInfo("A tool call failed", { tool, error })

/** Whether a KitchenNote change is one the Member's own message asked for, in their words. */
const noteAllowed = (input: Schema.Json, message: string): boolean =>
  isNoteRemoval(input) || (isNoteText(input) && statesNote(message, input.change.text))

const modelFailure = (error: AiError.AiError | Schema.SchemaError): TurnStopped =>
  stop(
    AiError.isAiError(error) && error.reason._tag === "QuotaExhaustedError" ? "quotaExhausted" : "modelUnavailable",
    diagnose(error)
  )

const modelTool = (tool: ToolDefinition) =>
  Tool.dynamic(tool.name, { description: tool.chatDescription, parameters: tool.inputSchema })

type ModelTools = Record<string, ReturnType<typeof modelTool>>

/** The tools as the model sees them. The loop runs the calls itself, so the toolkit never does. */
const toolkitOf = (definitions: readonly ToolDefinition[]): Toolkit.WithHandler<ModelTools> => ({
  tools: {
    ...Object.fromEntries(definitions.map((tool) => [tool.name, modelTool(tool)])),
    [suggestToolName]: suggestTool
  },
  handle: () => Effect.die(new Error("The agent loop resolves tool calls itself"))
})

interface ModelCall {
  readonly id: string
  readonly name: string
  readonly params: unknown
}

export class AgentRuntime extends Context.Service<
  AgentRuntime,
  {
    /**
     * One turn of a chat thread. The stream ends with exactly one `Done` or `Failed`. Closing it
     * interrupts the turn, which still closes its checkpoint.
     */
    readonly run: (request: TurnRequest) => Stream.Stream<AgentEvent>
    /**
     * Applies a proposed change the Member tapped: a new call outside the marked turn, with its own
     * checkpoint. Call it only for a Member's own tap, never with a model's output.
     */
    readonly apply: (viewer: ChatViewer, action: ProposedAction) => Stream.Stream<AgentEvent>
  }
>()("@refood/agent/AgentRuntime") {
  static readonly layerWith = (limits: TurnLimits) =>
    Layer.effect(
      AgentRuntime,
      Effect.gen(function* () {
        const model = yield* LanguageModel.LanguageModel
        const tools: McpToolsService["Service"] = yield* McpTools
        const threads = yield* ChatThreadStore
        const context = yield* HouseholdContextSource
        const photos = yield* DishPhotos
        const byName = new Map(tools.definitions.map((tool) => [tool.name, tool]))
        const toolkit = toolkitOf(tools.definitions)

        const stored = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
          effect.pipe(
            Effect.mapError((error) =>
              stop(error._tag === "ChatThreadNotFound" ? "threadNotFound" : "storageUnavailable", diagnose(error))
            ),
            Effect.timeoutOrElse({
              duration: limits.toolTimeout,
              orElse: () => Effect.fail(stop("storageUnavailable", "a storage call timed out"))
            })
          )

        /** One call through the tool surface, with its cards. A proposal stands in for a refusal. */
        const callTool = (
          session: Session,
          name: string,
          input: Schema.Json,
          emit: Emit,
          show: (card: ToolCard) => Effect.Effect<ChatCard>
        ): Effect.Effect<ToolAnswer & { readonly holdsImported: boolean }> =>
          session.call(name, input).pipe(
            Effect.flatMap((result) =>
              Effect.gen(function* () {
                const output = clip(JSON.stringify(result.content), maxToolResult)
                if (result.isError) {
                  const refused = isMarkedRefusal(result.content)
                  if (refused) {
                    yield* emit(AgentEvent.cases.Proposal.make({ action: { tool: name, input } }))
                  } else {
                    yield* logToolFailure(name, isToolError(result.content) ? result.content.error : "unknown")
                  }
                  return { outcome: refused ? "refused" : "failed", result: output, holdsImported: false } as const
                }
                yield* Effect.forEach(result.cards, show, { concurrency: 1, discard: true })
                return {
                  outcome: "succeeded",
                  result: result.untrusted ? quoteImported(output) : output,
                  holdsImported: result.untrusted
                } as const
              })
            ),
            Effect.timeoutOrElse({
              duration: limits.toolTimeout,
              orElse: () =>
                Effect.as(logToolFailure(name, "timed out"), {
                  outcome: "failed",
                  result:
                    "The call timed out and may or may not have happened. Read the current state before trying again.",
                  holdsImported: false
                } as const)
            })
          )

        const turn = (request: TurnRequest, emit: Emit, session: Session, state: ReturnType<typeof turnState>) =>
          Effect.gen(function* () {
            const { viewer, threadId } = request
            const thread = yield* stored(threads.get(viewer, threadId))
            const history = yield* stored(threads.recent(viewer, threadId, limits.historyMessages))
            const message = clip(request.message, maxReply)
            // Appending first refuses anyone but the thread's owner before a model is asked.
            yield* stored(
              threads.append(
                viewer,
                threadId,
                ChatMessage.make({
                  author: "member",
                  text: message,
                  at: yield* DateTime.now,
                  holdsImported: false,
                  cards: []
                })
              )
            )
            const household = yield* stored(context.load(viewer))
            const assembled = assemblePrompt({
              viewer,
              locale: request.locale,
              message,
              history,
              household,
              sharedThread: thread.sharedWithHousehold,
              imported: request.imported ?? [],
              today: DateTime.formatIsoDateUtc(yield* DateTime.now)
            })
            if (assembled.mark === "marked") {
              state.markImported()
              yield* session.markUntrusted
            }

            /** Shows a card and keeps it, so it can be saved and reloaded before the reply ends. */
            const keep = (placed: ChatCard) =>
              emit(cardEvent(placed)).pipe(
                Effect.andThen(stored(threads.showCard(viewer, threadId, placed))),
                Effect.catch((error) => Effect.logWarning("A card was not kept", { reason: error.reason })),
                Effect.as(placed)
              )
            const show = (card: ToolCard) => Effect.suspend(() => keep(state.cards.put(card)))

            const lookups = yield* FiberSet.make<void>()
            const saved: SavedPhoto[] = []
            /** Looks for a dish's photo beside the turn, which never waits for it to show a card. */
            const lookUp = (dish: string, found: (photo: RecipeImage) => Effect.Effect<void>) =>
              FiberSet.run(
                lookups,
                Effect.flatMap(photos.find(viewer, dish), Option.match({ onNone: () => Effect.void, onSome: found }))
              )

            /** Checks a suggestion and shows its card. */
            const suggest = (input: unknown): Effect.Effect<ToolAnswer> =>
              Result.match(readSuggestion(input), {
                onFailure: (problems) => Effect.succeed({ outcome: "failed", result: notShown(problems) } as const),
                onSuccess: (content) =>
                  Effect.gen(function* () {
                    const { id } = yield* show(
                      ToolCard.cases.Suggestion.make({ content, photo: Option.none(), savedAs: Option.none() })
                    )
                    yield* lookUp(content.title, (photo) =>
                      Effect.suspend(() =>
                        Option.match(state.cards.photograph(id, photo), {
                          onNone: () => Effect.void,
                          onSome: (placed) => Effect.asVoid(keep(placed))
                        })
                      )
                    )
                    return {
                      outcome: "succeeded",
                      result: "Shown to the Member as a card, not saved. Do not repeat the Recipe in your text."
                    } as const
                  })
              })

            /** Suggestions already answered while the model was still writing, by call id. */
            const answeredEarly = new Map<string, ToolAnswer>()

            const proposed = new Set<string>()
            /** A change proposed twice in one turn gets one button. */
            const emitOnce: Emit = (event) => {
              if (event._tag !== "Proposal") {
                return emit(event)
              }
              const key = `${event.action.tool} ${JSON.stringify(event.action.input)}`
              if (proposed.has(key)) {
                return Effect.void
              }
              proposed.add(key)
              return emit(event)
            }

            /** Checks one call against the turn's rules, and runs it when they allow. */
            const answer = (call: ModelCall): Effect.Effect<ToolAnswer> =>
              Effect.gen(function* () {
                if (call.name === suggestToolName) {
                  const early = answeredEarly.get(call.id)
                  return early === undefined ? yield* suggest(call.params) : early
                }
                const tool = byName.get(call.name)
                if (tool === undefined) {
                  return { outcome: "failed", result: "There is no such tool." }
                }
                const input = call.params
                if (!isInput(input)) {
                  return { outcome: "failed", result: "The arguments are not a JSON object." }
                }
                // A marked turn's note goes on to `mcp-server`, which refuses it and gets it proposed.
                if (tool.risk === "memory" && state.mark() === "unmarked" && !noteAllowed(input, message)) {
                  return { outcome: "refused", result: notStated }
                }
                const problems = tool.name === "create_recipe" ? createProblems(input) : []
                if (problems.length > 0) {
                  return {
                    outcome: "failed",
                    result: clip(`Not saved. Correct these: ${problems.join(" ")}`, maxToolResult)
                  }
                }
                const answered = yield* callTool(session, tool.name, input, emitOnce, (card) =>
                  Effect.tap(show(card), () =>
                    card._tag === "Recipe" && tool.name === "create_recipe" && Option.isNone(card.photo)
                      ? lookUp(card.content.title, (photo) =>
                          Effect.sync(() => {
                            saved.push({
                              recipeId: card.recipeId,
                              revisionId: card.revisionId,
                              photo: Option.some(photo)
                            })
                          })
                        )
                      : Effect.void
                  )
                )
                if (answered.holdsImported) {
                  state.markImported()
                }
                return answered
              })

            let prompt = Prompt.make(assembled.messages)
            let tokens = 0
            let toolCalls = 0
            for (let step = 1; ; step++) {
              let text = ""
              const calls: ModelCall[] = []
              let used: number | undefined
              let finish: Response.FinishReason | undefined
              const arriving = new Map<string, string>()
              yield* model
                .streamText({
                  prompt,
                  toolkit,
                  disableToolCallResolution: true,
                  toolCallValidation: "deferred"
                })
                .pipe(
                  Stream.mapError(modelFailure),
                  Stream.runForEach((part) => {
                    if (part.type === "text-delta") {
                      text += part.delta
                      state.say(part.delta)
                      return emit(AgentEvent.cases.TextDelta.make({ text: part.delta }))
                    }
                    // Each dish is shown as soon as its own arguments are whole, not when the answer ends.
                    if (part.type === "tool-params-start" && part.name === suggestToolName) {
                      arriving.set(part.id, "")
                    }
                    if (part.type === "tool-params-delta") {
                      const before = arriving.get(part.id)
                      if (before !== undefined) {
                        const text = before + part.delta
                        arriving.set(part.id, text)
                        const whole = completeArguments(text)
                        if (Option.isSome(whole)) {
                          arriving.delete(part.id)
                          return Effect.flatMap(suggest(whole.value), (answer) =>
                            Effect.sync(() => {
                              answeredEarly.set(part.id, answer)
                            })
                          )
                        }
                      }
                    }
                    if (part.type === "tool-call") {
                      calls.push({ id: part.id, name: part.name, params: part.params })
                    }
                    if (part.type === "finish") {
                      finish = part.reason
                      const input = part.usage.inputTokens.total
                      const output = part.usage.outputTokens.total
                      used = input === undefined || output === undefined ? undefined : input + output
                    }
                    return part.type === "error"
                      ? Effect.fail(stop("modelUnavailable", `error in the stream: ${diagnose(part.error)}`))
                      : Effect.void
                  }),
                  withModelSession(threadId),
                  OpenAiLanguageModel.withConfigOverride({ max_output_tokens: limits.maxOutputTokens }),
                  Effect.timeoutOrElse({
                    duration: limits.stepTimeout,
                    orElse: () => Effect.fail(stop("modelUnavailable", `step ${step.toString()} timed out`))
                  })
                )
              // A provider that reports no usage is counted by length, so the limit still holds.
              tokens += used ?? Math.ceil((JSON.stringify(prompt.content).length + text.length) / 4)
              // A cut off or blocked answer is not finished, and its tool calls may be incomplete.
              if (finish === undefined || finish === "length" || finish === "content-filter") {
                yield* stop("replyIncomplete", `step ${step.toString()} finished with ${finish ?? "nothing"}`)
              }
              if (calls.length === 0) {
                // Ending on silence would leave the Member with nothing and no reason why.
                if (text.trim() === "" && state.cards.all().length === 0) {
                  yield* stop("replyIncomplete", `step ${step.toString()} said nothing`)
                }
                yield* FiberSet.awaitEmpty(lookups).pipe(Effect.timeoutOption(photoPatience))
                // Added only now, so a new revision never gets in the way of the model's own edits.
                for (const { photo, recipeId, revisionId } of saved) {
                  if (Option.isSome(photo)) {
                    const card = yield* session.attachPhoto(recipeId, revisionId, photo.value)
                    if (Option.isSome(card)) {
                      yield* show(card.value)
                    }
                  }
                }
                return
              }
              if (step >= limits.maxSteps || toolCalls + calls.length > limits.maxToolCalls) {
                yield* stop("stepLimit", `step ${step.toString()}, ${(toolCalls + calls.length).toString()} tool calls`)
              }
              if (tokens >= limits.maxTokens) {
                yield* stop("tokenLimit", `${tokens.toString()} tokens after step ${step.toString()}`)
              }
              toolCalls += calls.length

              const results: Prompt.ToolMessagePartEncoded[] = []
              for (const call of calls) {
                yield* emit(AgentEvent.cases.ToolStarted.make({ callId: call.id, tool: call.name }))
                const { outcome, result } = yield* answer(call)
                yield* emit(AgentEvent.cases.ToolFinished.make({ callId: call.id, tool: call.name, outcome }))
                results.push({
                  type: "tool-result",
                  id: call.id,
                  name: call.name,
                  isFailure: outcome !== "succeeded",
                  result
                })
              }
              prompt = Prompt.concat(prompt, [
                {
                  role: "assistant",
                  content: [
                    ...(text === "" ? [] : [{ type: "text" as const, text }]),
                    ...calls.map((call) => ({
                      type: "tool-call" as const,
                      id: call.id,
                      name: call.name,
                      params: call.params
                    }))
                  ]
                },
                { role: "tool", content: results }
              ])
            }
          })

        /**
         * Runs a body inside one `McpTools` turn, then ends the stream with the turn's Undo
         * reference and one terminal element. The turn closes its checkpoint however it ends, so the
         * reference is sent only once it can be undone.
         */
        const events = (
          viewer: ChatViewer,
          about: Readonly<Record<string, string>>,
          body: (emit: Emit, session: Session) => Effect.Effect<void, TurnStopped, Scope.Scope>,
          persist: Effect.Effect<void>
        ): Stream.Stream<AgentEvent> =>
          Stream.callback<AgentEvent>(
            (queue) =>
              Effect.suspend(() => {
                const emit: Emit = (event) => Effect.asVoid(Queue.offer(queue, event))
                const failed = (reason: AgentFailure, detail: string) =>
                  Effect.as(
                    Effect.logWarning("An agent turn stopped", { reason, detail }),
                    AgentEvent.cases.Failed.make({ reason })
                  )
                return tools
                  .turn(viewer, (session) =>
                    body(emit, session).pipe(
                      Effect.scoped,
                      Effect.timeoutOrElse({
                        duration: limits.turnTimeout,
                        orElse: () => Effect.fail(stop("timedOut", "the turn reached its time limit"))
                      }),
                      Effect.matchEffect({
                        onSuccess: () => Effect.succeed(AgentEvent.cases.Done.make({})),
                        onFailure: ({ detail, reason }) => failed(reason, detail)
                      }),
                      Effect.flatMap((terminal) =>
                        Effect.map(session.recorded, (checkpoint) => ({ terminal, checkpoint }))
                      )
                    )
                  )
                  .pipe(
                    // `McpTools` answers a failing tool itself; what still dies here is its storage.
                    Effect.catchDefect((defect) =>
                      Effect.map(failed("storageUnavailable", `crashed: ${diagnose(defect)}`), (terminal) => ({
                        terminal,
                        checkpoint: Option.none()
                      }))
                    ),
                    Effect.flatMap(({ terminal, checkpoint }) =>
                      Effect.gen(function* () {
                        if (Option.isSome(checkpoint)) {
                          yield* emit(AgentEvent.cases.Checkpoint.make({ checkpointId: checkpoint.value }))
                        }
                        yield* persist
                        yield* emit(terminal)
                      })
                    ),
                    // An interrupted turn skips the above: still keep what was said.
                    Effect.ensuring(persist),
                    Effect.andThen(Queue.end(queue)),
                    Effect.annotateLogs(about)
                  )
              }),
            { bufferSize: 64 }
          )

        const run = (request: TurnRequest): Stream.Stream<AgentEvent> =>
          Stream.suspend(() => {
            const state = turnState()
            // Cards stay after the reply is taken, so this keeps a turn of cards alone from being saved twice.
            let kept = false
            const persist = Effect.suspend(() => {
              const reply = state.takeReply()
              const cards = state.cards.all()
              if (reply === "" && (cards.length === 0 || kept)) {
                return Effect.void
              }
              kept = true
              return Effect.gen(function* () {
                yield* stored(
                  threads.append(
                    request.viewer,
                    request.threadId,
                    ChatMessage.make({
                      author: "agent",
                      text: clip(reply, maxReply),
                      at: yield* DateTime.now,
                      holdsImported: state.mark() === "marked",
                      cards
                    })
                  )
                )
              }).pipe(
                Effect.catch((error) =>
                  Effect.logError("A reply was not saved", { reason: error.reason, detail: error.detail })
                )
              )
            })
            return events(
              request.viewer,
              { threadId: request.threadId },
              (emit, session) => turn(request, emit, session, state),
              persist
            )
          })

        const apply = (viewer: ChatViewer, action: ProposedAction): Stream.Stream<AgentEvent> =>
          events(
            viewer,
            {},
            (emit, session) =>
              Effect.gen(function* () {
                const tool = byName.get(action.tool)
                const input = action.input
                if (tool === undefined || tool.readOnly || !isInput(input)) {
                  yield* stop("actionFailed", "not an action a Member can apply")
                } else {
                  // A session of its own, so it is unmarked: the Member's tap is the authority.
                  const cards = makeTurnCards()
                  const { outcome } = yield* callTool(session, tool.name, input, emit, (card) => {
                    const placed = cards.put(card)
                    return Effect.as(emit(cardEvent(placed)), placed)
                  })
                  if (outcome !== "succeeded") {
                    yield* stop("actionFailed", `${tool.name} ${outcome}`)
                  }
                }
              }),
            Effect.void
          )

        return AgentRuntime.of({ run, apply })
      })
    )

  static readonly layer = AgentRuntime.layerWith(defaultTurnLimits)
}
