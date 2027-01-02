import {
  type AgentCheckpointId,
  AgentEvent,
  type AgentFailure,
  type ChatCard,
  type ChatCardId,
  ChatMessage,
  type ChatMessageId,
  ChatPhotoFiles,
  type ChatPhotoId,
  type ChatThreadId,
  ChatThreadStore,
  ChefModelSource,
  type ChatViewer,
  clipText,
  type Dish,
  DishPhotos,
  HouseholdContextSource,
  type Locale,
  type NamedPantryChange,
  PhotoTarget,
  type ProposedAction,
  type RecipeImage,
  rewrittenPantryFoods,
  todayAt,
  ToolCard,
  ModelFailure,
  modelCauses,
  outageAnnotations,
  quotaAnnotations
} from "@refood/domain"
import {
  type McpTools as McpToolsService,
  McpTools,
  pantryChangesIn,
  pantryClearsMany,
  SavedCardResult,
  saveSuggestionToolName,
  type Session,
  type ToolDefinition,
  updatePantryToolName
} from "@refood/mcp-server"
import {
  Clock,
  Context,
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
import { LanguageModel, Tool, Toolkit } from "effect/ai"
import { cardEvent, makeTurnCards } from "./Cards.ts"
import { chefEngine } from "./ChefEngine.ts"
import { ChefEngineSettings } from "./ChefEngineSettings.ts"
import { ClaudeCode } from "./ClaudeCode.ts"
import type { ClaudeTool } from "./ClaudeEngine.ts"
import { diagnose } from "./Diagnosis.ts"
import { statesNote } from "./Guard.ts"
import {
  type Emit,
  type PlacedAnswer,
  stop,
  type SuggestionAnswer,
  type ToolAnswer,
  type TurnDesk,
  type TurnStopped
} from "./Engine.ts"
import { type ModelTools, modelTool, type ToolRequest } from "./ModelStep.ts"
import { openCodeAnswer } from "./OpenCodeEngine.ts"
import { makePlaceholders, writtenTitle } from "./Placeholders.ts"
import { alreadyRecorded, refusedAgainLog } from "./PantryPrompt.ts"
import {
  assemblePrompt,
  brokenOff,
  photoMessage,
  type PromptPhoto,
  quoteImported,
  type TurnMark
} from "./PromptAssembly.ts"
import { awaitsTap } from "./Taps.ts"
import { stoppedWords } from "./TurnBudget.ts"
import { makeMender, polish, repairScripts, repairStrings } from "./Ukrainian.ts"
import {
  proposalRefusals,
  proposalShown,
  proposePantryTool,
  proposePantryToolName,
  readPantryProposal
} from "./PantryPhotoTool.ts"
import {
  draftKnowledge,
  proposeWeekTool,
  proposeWeekToolName,
  readWeekDraft,
  weekRefusal,
  weekShown
} from "./WeekDraftTool.ts"
import {
  dishFrom,
  linkedSave,
  readSuggestion,
  type Refusal,
  replacesOf,
  suggestTool,
  suggestToolName
} from "./Suggestion.ts"

export interface TurnLimits {
  /** The most model calls in one turn. */
  readonly maxSteps: number
  /** The most tool calls in one turn, however many each model call asks for. */
  readonly maxToolCalls: number
  /** Tokens, input and output over all steps, after which no further step starts. */
  readonly maxTokens: number
  /** Output tokens of one model call, reasoning included. */
  readonly maxOutputTokens: number
  /** The longest a model may send nothing at all: no text, arguments or reasoning. */
  readonly silenceTimeout: Duration.Duration
  /** How long after its last whole tool call a silent stream is taken to have ended. */
  readonly stallTimeout: Duration.Duration
  /** How long after text that ends a sentence, with no tool call, a silent stream is taken to have ended. */
  readonly textStallTimeout: Duration.Duration
  /** The longest a model call may run without having shown the Member anything. */
  readonly unshownTimeout: Duration.Duration
  /** The whole turn. It stays well under the 30 minutes after which a checkpoint counts as abandoned. */
  readonly turnTimeout: Duration.Duration
  /** How much of `turnTimeout` is kept for the last step, which says how far the turn got. */
  readonly closingReserve: Duration.Duration
  /** One model call, however much it shows. */
  readonly stepTimeout: Duration.Duration
  /** One tool or storage call. */
  readonly toolTimeout: Duration.Duration
  readonly historyMessages: number
}

export const defaultTurnLimits: TurnLimits = {
  maxSteps: 60,
  // A week of meals takes a product search for each ingredient, then the cart.
  maxToolCalls: 250,
  maxTokens: 2_000_000,
  // Three complete Recipes in one answer, and the model's reasoning.
  maxOutputTokens: 16_000,
  silenceTimeout: Duration.seconds(30),
  // A second tool call has been seen 2.3 seconds after the first.
  stallTimeout: Duration.seconds(4),
  // Longer, since ending at a sentence would lose a tool call the model was about to write.
  textStallTimeout: Duration.seconds(8),
  // Two attempts that show nothing take 200 seconds at most, well inside the turn's limit.
  unshownTimeout: Duration.seconds(100),
  turnTimeout: Duration.minutes(20),
  closingReserve: Duration.minutes(4),
  stepTimeout: Duration.minutes(3),
  toolTimeout: Duration.seconds(60),
  historyMessages: 20
}

export interface TurnRequest {
  readonly viewer: ChatViewer
  readonly threadId: ChatThreadId
  /** The name the client gave the message. One the thread has already starts no second turn. */
  readonly messageId?: ChatMessageId
  /** The Member's own words, none for a message of photos alone. Anything else goes in `imported`. */
  readonly message: string
  /** Photos the Member uploaded for this message. */
  readonly photos?: readonly ChatPhotoId[]
  readonly locale: Locale
  /** Imported content the turn starts with, such as the Recipe a Member asks about. */
  readonly imported?: readonly string[]
}

/** How long a finished answer waits for photos still being looked for. */
const photoPatience = "20 seconds"

const notShown = ({ problems, title }: Refusal) =>
  clip(
    [
      `Not shown${Option.match(title, { onNone: () => "", onSome: (dish) => `: "${dish}"` })}.`,
      "Correct these and call again for this dish only; the dishes shown as cards are done.",
      ...problems.map((problem) => problem.message)
    ].join(" "),
    maxToolResult
  )

/** Which rules refused a Recipe, and how often: names and counts, never what it says. */
const logRefused = (tool: string, problems: readonly { readonly rule: string }[]) => {
  const rules: Record<string, number> = {}
  for (const { rule } of problems) {
    rules[rule] = (rules[rule] ?? 0) + 1
  }
  return Effect.logInfo("A Recipe was refused", { tool, rules })
}

/** What a turn has said and shown, and whether it has held imported content. A mark is never removed. */
const turnState = () => {
  let reply = ""
  let mark: TurnMark = "unmarked"
  let finished = false
  return {
    cards: makeTurnCards(),
    mark: (): TurnMark => mark,
    markImported: () => {
      mark = "marked"
    },
    say: (text: string) => {
      reply += text
    },
    length: () => reply.length,
    /** The model has given its whole answer. */
    finish: () => {
      finished = true
    },
    finished: () => finished,
    /** Keeps `text` as what was said since the reply was `from` long. */
    rewrite: (from: number, text: string) => {
      reply = reply.slice(0, from) + text
    },
    /** The reply so far, handed over once. */
    takeReply: () => {
      const said = reply
      reply = ""
      return said
    }
  }
}

/** The arguments of a call that rewrites a Recipe, with its words repaired. */
const worded = (tool: string, input: Schema.Json): Schema.Json => {
  const repaired = tool === "update_recipe" ? repairStrings(input) : input
  return isJson(repaired) ? repaired : input
}

const isJson = Schema.is(Schema.Json)

/** The longest tool result a model reads, and the longest reply the thread keeps. */
const maxToolResult = 40_000
const maxReply = 20_000

const clip = (text: string, limit: number): string => clipText(text, limit, { measure: "utf16", ellipsis: "…" })

const notStated =
  "Refused. A KitchenNote must copy, word for word, a whole sentence of the Member's own message in this turn, without the words that ask you to remember it. Nothing was saved."

const clearsTooMuch =
  "Not done: it empties more than ten foods at once. The Member has a button to confirm it; say that it is waiting for their tap."

const isInput = Schema.is(Schema.Record(Schema.String, Schema.Json))

const asObject = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))
const withMode = (input: Readonly<Record<string, Schema.Json>>): Schema.Json => ({ mode: "set", ...input })

/** What `update_kitchen_notes` may do without a new text to check: remove a note. */
const isNoteRemoval = Schema.is(Schema.Struct({ change: Schema.TaggedStruct("Remove", {}) }))
const isNoteText = Schema.is(Schema.Struct({ change: Schema.Struct({ text: Schema.String }) }))

/** The refusal `mcp-server` answers with in a marked turn. */
const isMarkedRefusal = Schema.is(Schema.Struct({ error: Schema.Literal("TaintedTurnToolRefused") }))

const decodeSavedCard = Schema.decodeUnknownOption(SavedCardResult)

/** The cards that show a whole list, which the chef's text must not show again. */
const listCards: ReadonlySet<ToolCard["_tag"]> = new Set([
  "RecipeList",
  "WeeklyPlan",
  "ShoppingList",
  "Products",
  "CartChange",
  "Pantry"
])

/**
 * What the model reads after a result that put a list on screen. It stands with the result, which
 * models follow better than a rule at the top of the prompt.
 */
const cardNote = (cards: readonly ToolCard[], lookedUp: boolean): string => {
  if (!cards.some((card) => listCards.has(card._tag))) {
    return ""
  }
  const counts = cards.flatMap((card) =>
    card._tag === "RecipeList" ? [` The card holds ${String(card.recipes.length)} saved Recipes.`] : []
  )
  const unless = lookedUp ? ", unless you go on to change something: then they see only the change" : ""
  return `\n\nThe Member sees this as a card that shows every item${unless}.${counts.join("")} Write one or two sentences and no list: what stands out, what is missing, or what to do next. Do not name the items one by one. The card is drawn after your words, so never say where it is.`
}

const isToolError = Schema.is(Schema.Struct({ error: Schema.String }))

/** A tool call that did not work, by the tool and the tag of its error. */
const logToolFailure = (tool: string, error: string) => Effect.logInfo("A tool call failed", { tool, error })

/** Whether a KitchenNote change is one the Member's own message asked for, in their words. */
const noteAllowed = (input: Schema.Json, message: string): boolean =>
  isNoteRemoval(input) || (isNoteText(input) && statesNote(message, input.change.text))

/** The tools as the model sees them. The loop runs the calls itself, so the toolkit never does. */
export const toolkitOf = (definitions: readonly ToolDefinition[]): Toolkit.WithHandler<ModelTools> => ({
  tools: {
    ...Object.fromEntries(definitions.map((tool) => [tool.name, modelTool(tool)])),
    [suggestToolName]: suggestTool,
    [proposePantryToolName]: proposePantryTool,
    [proposeWeekToolName]: proposeWeekTool
  },
  handle: () => Effect.die(new Error("The agent loop resolves tool calls itself"))
})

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
    /** Runs a proposed change. With `cardId` it runs only while that proposal is waiting. */
    readonly apply: (
      viewer: ChatViewer,
      action: ProposedAction,
      cardId?: Option.Option<ChatCardId>
    ) => Stream.Stream<AgentEvent>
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
        const chatPhotos = yield* ChatPhotoFiles
        const offered = tools.definitions.filter((tool) => tool.offeredTo !== "outside")
        const byName = new Map(offered.map((tool) => [tool.name, tool]))
        /** The same tools for either engine: refood's own, and the two that only the chat has. */
        const claudeTools: readonly ClaudeTool[] = [
          ...offered.map(({ chatDescription, inputSchema, name, readOnly }) => ({
            name,
            description: chatDescription,
            inputSchema,
            readOnly
          })),
          {
            name: suggestToolName,
            description: suggestTool.description ?? suggestToolName,
            inputSchema: { ...Tool.getJsonSchema(suggestTool) },
            readOnly: false
          },
          {
            name: proposePantryToolName,
            description: proposePantryTool.description ?? proposePantryToolName,
            inputSchema: { ...Tool.getJsonSchema(proposePantryTool) },
            readOnly: false
          },
          {
            name: proposeWeekToolName,
            description: proposeWeekTool.description ?? proposeWeekToolName,
            inputSchema: { ...Tool.getJsonSchema(proposeWeekTool) },
            readOnly: false
          }
        ]
        const engine = yield* chefEngine(
          yield* ChefEngineSettings,
          yield* ClaudeCode,
          claudeTools,
          openCodeAnswer(model, toolkitOf(offered)),
          (yield* ChefModelSource).chosen
        )

        const stored = <A, E extends { readonly _tag: string }>(effect: Effect.Effect<A, E>) =>
          effect.pipe(
            Effect.mapError((error) =>
              stop(
                error._tag === "ChatThreadNotFound"
                  ? "threadNotFound"
                  : error._tag === "ChatPhotoNotFound"
                    ? "photoGone"
                    : error._tag === "ChatMessageRepeated"
                      ? "messageRepeated"
                      : "storageUnavailable",
                diagnose(error)
              )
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
          show: (card: ToolCard) => Effect.Effect<unknown>
        ): Effect.Effect<ToolAnswer & { readonly holdsImported: boolean }> =>
          session.call(name, input).pipe(
            Effect.flatMap((result) =>
              Effect.gen(function* () {
                const output = clip(JSON.stringify(result.content), maxToolResult)
                if (result.isError) {
                  const refused = isMarkedRefusal(result.content)
                  if (refused) {
                    // What the button names goes out before the button.
                    yield* Effect.forEach(result.cards, show, { concurrency: 1, discard: true })
                    yield* emit(
                      AgentEvent.cases.Proposal.make({
                        action: { tool: name, input },
                        ...(result.cart === undefined ? {} : { cart: result.cart })
                      })
                    )
                  } else {
                    yield* logToolFailure(name, isToolError(result.content) ? result.content.error : "unknown")
                  }
                  return {
                    outcome: refused ? "refused" : "failed",
                    result: refused ? awaitsTap(name) : output,
                    holdsImported: false
                  } as const
                }
                yield* Effect.forEach(result.cards, show, { concurrency: 1, discard: true })
                const saved = name === saveSuggestionToolName ? decodeSavedCard(result.content) : Option.none()
                if (Option.isSome(saved)) {
                  const { cardId, recipeId } = saved.value
                  yield* emit(AgentEvent.cases.SuggestionSaved.make({ cardId, recipeId }))
                }
                return {
                  outcome: "succeeded",
                  result: `${result.untrusted ? quoteImported(output) : output}${cardNote(result.cards, byName.get(name)?.readOnly === true)}`,
                  holdsImported: result.untrusted,
                  ...(result.changes === undefined ? {} : { changes: result.changes })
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
            const sent = request.photos ?? []
            // Appending first refuses anyone but the thread's owner before a model is asked.
            yield* stored(
              threads.append(
                viewer,
                threadId,
                ChatMessage.make({
                  ...(request.messageId === undefined ? {} : { id: request.messageId }),
                  author: "member",
                  text: message,
                  at: yield* DateTime.now,
                  holdsImported: false,
                  photos: sent,
                  cards: []
                })
              )
            )
            // Read after the message is kept, which is what shows that the photos are the Member's own.
            const shownPhotos = yield* Effect.forEach(
              photoMessage(sent, history).ids,
              (id) =>
                Effect.map(
                  chatPhotos.read(viewer, id),
                  Option.map((data): PromptPhoto => ({ id, data }))
                ),
              { concurrency: 4 }
            ).pipe(
              Effect.map((found) => found.flatMap(Option.toArray)),
              Effect.timeoutOrElse({
                duration: limits.toolTimeout,
                orElse: () => Effect.fail(stop("storageUnavailable", "reading photos timed out"))
              })
            )
            // A chef that cannot see a photo just sent must not answer as if it had.
            if (shownPhotos.length < sent.length) {
              yield* stop("photoGone", "a sent photo could not be read")
            }
            const household = yield* stored(context.load(viewer))
            const assembled = assemblePrompt({
              viewer,
              locale: request.locale,
              message,
              sent,
              photos: shownPhotos,
              history,
              household,
              sharedThread: thread.sharedWithHousehold,
              imported: request.imported ?? [],
              today: todayAt(yield* DateTime.now)
            })
            if (assembled.mark === "marked") {
              state.markImported()
              yield* session.markUntrusted
            }
            yield* session.markPhotos(assembled.photos)

            /** Shows a card and keeps it, so it can be saved and reloaded before the reply ends. */
            const keep = (placed: ChatCard) =>
              emit(cardEvent(placed)).pipe(
                Effect.andThen(stored(threads.showCard(viewer, threadId, placed))),
                Effect.catch((error) => Effect.logWarning("A card was not kept", { reason: error.reason })),
                Effect.as(placed)
              )
            const show = (card: ToolCard, placeholder: Option.Option<ChatCardId> = Option.none()) =>
              Effect.suspend(() => keep(state.cards.put(card, placeholder)))
            const placeholders = makePlaceholders()

            const lookups = yield* FiberSet.make()
            /** Looks for a dish's photo beside the turn, which never waits for it to show a card. */
            const lookUp = (dish: Dish, target: PhotoTarget, found: (photo: RecipeImage) => Effect.Effect<void>) =>
              FiberSet.run(
                lookups,
                Effect.flatMap(
                  photos.find(viewer, dish, target),
                  Option.match({ onNone: () => Effect.void, onSome: found })
                )
              )

            /** Checks a suggestion and shows its card. */
            const suggest = (callId: string, input: unknown, shows: () => void): Effect.Effect<SuggestionAnswer> =>
              Result.match(readSuggestion(repairStrings(input)), {
                onFailure: (refusal) =>
                  Effect.as(logRefused(suggestToolName, refusal.problems), {
                    outcome: "failed",
                    result: notShown(refusal),
                    refusedByChecks: true
                  } as const),
                onSuccess: (content) =>
                  Effect.gen(function* () {
                    shows()
                    state.cards.acted()
                    // Only this thread's suggestions, earlier or of this turn, can step back.
                    const known = new Map(
                      [...history.flatMap((stored) => stored.cards), ...state.cards.all()].flatMap(({ card, id }) =>
                        card._tag === "Suggestion" ? [[String(id), id] as const] : []
                      )
                    )
                    const replaces = [...new Set(replacesOf(input))].flatMap((cardId) =>
                      Option.toArray(Option.fromUndefinedOr(known.get(cardId)))
                    )
                    const { id } = yield* show(
                      ToolCard.cases.Suggestion.make({
                        content,
                        photo: Option.none(),
                        savedAs: Option.none(),
                        ...(replaces.length === 0 ? {} : { replaces })
                      }),
                      placeholders.fill(callId)
                    )
                    yield* lookUp(
                      dishFrom(content.title, input),
                      PhotoTarget.cases.Card.make({ cardId: id }),
                      (photo) =>
                        Effect.suspend(() =>
                          Option.match(state.cards.photograph(id, photo), {
                            onNone: () => Effect.void,
                            onSome: (placed) => Effect.asVoid(keep(placed))
                          })
                        )
                    )
                    return {
                      outcome: "succeeded",
                      result: `Shown to the Member as a card with cardId "${id}".${replaces.length === 0 ? "" : ` It replaces ${String(replaces.length)} earlier ${replaces.length === 1 ? "card" : "cards"}, which step back.`} It is not saved: save_suggestion with that cardId saves it. Do not repeat the Recipe in your text.`,
                      refusedByChecks: false
                    } as const
                  })
              })

            /** Shows what photos of food would change in the Pantry, as a card. Nothing is written. */
            const proposePantry = (input: unknown) =>
              Effect.gen(function* () {
                // Without a photo there is nothing to have read, and the words go to `update_pantry`.
                const read = assembled.photos === "none" ? Result.fail("noPhoto" as const) : readPantryProposal(input)
                if (Result.isFailure(read)) {
                  yield* Effect.logInfo("A Pantry proposal was refused", { reason: read.failure })
                  return { outcome: "refused", result: proposalRefusals[read.failure] } as const
                }
                state.cards.acted()
                yield* show(ToolCard.cases.PantryPhoto.make({ proposal: read.success, applied: Option.none() }))
                return { outcome: "succeeded", result: proposalShown } as const
              })

            /** What this turn's reads found, for a week to name the Recipes they showed. */
            const lookedCards: ToolCard[] = []
            /** Shows a week the chef put together, as a card. Nothing is saved. */
            const proposeWeek = (input: unknown) =>
              Effect.gen(function* () {
                const knows = draftKnowledge(
                  [...history.flatMap((stored) => stored.cards), ...state.cards.all()],
                  lookedCards,
                  household.members.map((member) => member.id)
                )
                const read = readWeekDraft(input, knows)
                if (Result.isFailure(read)) {
                  yield* Effect.logInfo("A week was refused", { reason: read.failure._tag })
                  return { outcome: "refused", result: weekRefusal(read.failure) } as const
                }
                state.cards.acted()
                yield* show(ToolCard.cases.WeekDraft.make({ draft: read.success, applied: Option.none() }))
                return { outcome: "succeeded", result: weekShown } as const
              })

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
              // Kept with the message at once, so a reload or another device offers it too.
              const shown = event.cart === undefined ? {} : { cart: event.cart }
              const card = state.cards.put(
                ToolCard.cases.Proposal.make({ action: event.action, state: "waiting", ...shown })
              )
              return stored(threads.showCard(viewer, threadId, card)).pipe(
                Effect.catch((error) => Effect.logWarning("A proposal was not kept", { reason: error.reason })),
                Effect.andThen(
                  emit(AgentEvent.cases.Proposal.make({ action: event.action, cardId: card.id, ...shown }))
                )
              )
            }

            /** What this turn's calls have written to the Pantry. */
            const recorded: NamedPantryChange[] = []
            /** The products searched for and put into the cart, which is how far a cart is filled. */
            const sought = new Set<string>()
            const added = new Set<string>()
            let told = ""
            const count = (card: ToolCard) => {
              if (card._tag === "Products" && card.query !== undefined) {
                sought.add(card.query)
              }
              if (card._tag === "CartChange") {
                for (const change of card.diff) {
                  if (change.to > change.from) added.add(change.productId)
                }
              }
            }
            const progress = Effect.suspend(() => {
              const done = added.size
              const total = Math.max(sought.size, done)
              const now = `${String(done)}/${String(total)}`
              // Nothing to say before something was searched for a cart that is being filled.
              if (done === 0 || now === told) return Effect.void
              told = now
              return emit(AgentEvent.cases.Progress.make({ done, total }))
            })
            /** A call that was not handled early shows nothing an attempt has to know about. */
            const alreadyAnswered = (): void => undefined
            /** Whether a call of the step before was refused by the checks. */
            let correcting = false
            /** Checks one call against the turn's rules, and runs it when they allow. */
            const answer = (
              call: ToolRequest,
              early: ReadonlyMap<string, SuggestionAnswer>
            ): Effect.Effect<PlacedAnswer> =>
              Effect.gen(function* () {
                if (call.name === suggestToolName) {
                  const answered = early.get(call.id) ?? (yield* suggest(call.id, call.params, alreadyAnswered))
                  correcting ||= answered.refusedByChecks
                  return answered
                }
                if (call.name === proposePantryToolName) {
                  return yield* proposePantry(call.params)
                }
                if (call.name === proposeWeekToolName) {
                  return yield* proposeWeek(call.params)
                }
                const tool = byName.get(call.name)
                if (tool === undefined) {
                  return { outcome: "failed", result: "There is no such tool." }
                }
                const given = call.params
                if (!isInput(given)) {
                  return { outcome: "failed", result: "The arguments are not a JSON object." }
                }
                const input = tool.name === "update_recipe" ? linkedSave(given) : given
                // Emptying a large part of the Pantry is the Member's to confirm, marked turn or not.
                if (tool.name === updatePantryToolName && pantryClearsMany(input)) {
                  yield* emitOnce(AgentEvent.cases.Proposal.make({ action: { tool: tool.name, input } }))
                  return { outcome: "refused", result: clearsTooMuch }
                }
                const asked = tool.name === updatePantryToolName ? pantryChangesIn(input) : []
                const rewritten = rewrittenPantryFoods(recorded, asked)
                if (rewritten.length > 0) {
                  yield* Effect.logInfo(refusedAgainLog, { tool: tool.name })
                  return { outcome: "refused", result: alreadyRecorded(rewritten) }
                }
                // A marked turn's note goes on to `mcp-server`, which refuses it and gets it proposed.
                if (tool.risk === "memory" && state.mark() === "unmarked" && !noteAllowed(input, message)) {
                  return { outcome: "refused", result: notStated }
                }
                // Reads run side by side, so their cards wait to be placed in the order asked.
                const looked: ToolCard[] = []
                const answered = yield* callTool(session, tool.name, worded(tool.name, input), emitOnce, (card) => {
                  count(card)
                  lookedCards.push(card)
                  return tool.readOnly
                    ? Effect.sync(() => looked.push(card))
                    : show(card, card._tag === "Recipe" ? placeholders.fill(call.id) : Option.none())
                })
                if (!tool.readOnly && answered.outcome === "succeeded") {
                  recorded.push(...asked)
                  state.cards.acted()
                }
                if (answered.holdsImported) {
                  state.markImported()
                }
                const place = Effect.forEach(
                  looked,
                  (card) => Option.match(state.cards.lookedUp(card), { onNone: () => Effect.void, onSome: keep }),
                  { concurrency: 1, discard: true }
                )
                return { ...answered, place }
              })

            /** What was only looked up, shown once it is known that the turn acted on nothing. */
            const release = Effect.suspend(() => Effect.forEach(state.cards.release(), keep, { discard: true }))

            const started = yield* Clock.currentTimeMillis
            const elapsed = Effect.map(Clock.currentTimeMillis, (now) => now - started)

            /** What the Member is shown of the reply, corrected as it is said (`Ukrainian.ts`). */
            const mender = makeMender(todayAt(yield* DateTime.now))
            const shown = (text: string) =>
              text === "" ? Effect.void : emit(AgentEvent.cases.TextDelta.make({ text }))
            const speak = (text: string) =>
              Effect.suspend(() => {
                state.say(text)
                return shown(mender.push(text))
              })
            const sayRest = Effect.suspend(() => shown(mender.flush()))

            /** Says `words` as a paragraph of the reply. */
            const add = (words: string) => Effect.suspend(() => speak(`${state.length() > 0 ? "\n\n" : ""}${words}`))

            /** Ends the answer: it is whole, whatever it took to get there. */
            const conclude = Effect.gen(function* () {
              state.finish()
              yield* sayRest
              yield* release
              yield* FiberSet.awaitEmpty(lookups).pipe(Effect.timeoutOption(photoPatience))
            })

            const stopped = Effect.flatMap(session.recorded, (checkpoint) =>
              add(stoppedWords(request.locale, Option.isSome(checkpoint)))
            )

            const desk: TurnDesk = {
              threadId,
              locale: request.locale,
              messages: assembled.messages,
              limits,
              tally: { steps: 0, toolCalls: 0, tokens: 0, lastStepTokens: 0 },
              elapsed,
              voice: {
                length: state.length,
                rewrite: (from, text) => {
                  state.rewrite(from, text)
                  mender.drop()
                },
                say: speak
              },
              hasCards: state.cards.any,
              drafting: {
                begin: placeholders.begin,
                read: ({ id, name, text }) =>
                  Option.match(writtenTitle(name, text), {
                    onNone: () => Effect.succeed(false),
                    onSome: (written) => {
                      const title = repairScripts(written)
                      return Effect.as(
                        emit(AgentEvent.cases.Writing.make({ id: placeholders.write(id, title), title })),
                        true
                      )
                    }
                  })
              },
              emit,
              suggest,
              readsOnly: (name) => byName.get(name)?.readOnly === true,
              answer,
              takeCorrecting: () => {
                const was = correcting
                correcting = false
                return was
              },
              add,
              progress,
              stopped,
              conclude
            }

            const answered = engine(desk).pipe(
              // A backstop for a step that ran past the time kept for the last one.
              Effect.timeoutOrElse({
                duration: limits.turnTimeout,
                orElse: () =>
                  // A finished answer that was only waiting for photos is left as it is.
                  state.finished()
                    ? Effect.void
                    : Effect.logWarning("A turn ran out of time").pipe(
                        Effect.andThen(stopped),
                        Effect.andThen(conclude)
                      )
              })
            )
            // A failed turn still shows what it looked up. A stopped one has nobody to show it to.
            yield* answered.pipe(Effect.tapError(() => Effect.andThen(sayRest, release)))
          })

        /**
         * Runs a body inside one `McpTools` turn, then ends the stream with the turn's Undo
         * reference and one terminal element. The turn closes its checkpoint however it ends, so the
         * reference is sent only once it can be undone.
         */
        const events = (
          member: ChatViewer & { readonly threadId?: ChatThreadId; readonly locale?: Locale },
          about: Readonly<Record<string, string>>,
          body: (emit: Emit, session: Session) => Effect.Effect<void, TurnStopped, Scope.Scope>,
          /** Keeps what came of it, with the checkpoint it recorded when it recorded one. */
          persist: (checkpoint: Option.Option<AgentCheckpointId>) => Effect.Effect<void>
        ): Stream.Stream<AgentEvent> =>
          Stream.callback<AgentEvent>(
            (queue) =>
              Effect.suspend(() => {
                const emit: Emit = (event) => Effect.asVoid(Queue.offer(queue, event))
                const failed = (reason: AgentFailure, detail: string) =>
                  Effect.as(
                    Effect.logWarning("An agent turn stopped", {
                      reason,
                      detail,
                      ...(Schema.is(ModelFailure)(reason) ? outageAnnotations("model", modelCauses[reason]) : {}),
                      ...(reason === "quotaExhausted" ? quotaAnnotations : {})
                    }),
                    AgentEvent.cases.Failed.make({ reason })
                  )
                return tools
                  .turn(member, (session) =>
                    body(emit, session).pipe(
                      Effect.scoped,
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
                        yield* persist(checkpoint)
                        yield* emit(terminal)
                      })
                    ),
                    // An interrupted turn skips the above: still keep what was said.
                    Effect.ensuring(persist(Option.none())),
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
            const persist = (checkpoint: Option.Option<AgentCheckpointId>) =>
              Effect.suspend(() => {
                const reply = state.takeReply()
                const cards = state.cards.all()
                if (reply === "" && (cards.length === 0 || kept)) {
                  return Effect.void
                }
                kept = true
                return Effect.gen(function* () {
                  const said = polish(reply, todayAt(yield* DateTime.now))
                  yield* stored(
                    threads.append(
                      request.viewer,
                      request.threadId,
                      ChatMessage.make({
                        author: "agent",
                        text: state.finished() ? clip(said, maxReply) : brokenOff(said, maxReply),
                        at: yield* DateTime.now,
                        holdsImported: state.mark() === "marked",
                        cards,
                        // Undo of the turn survives a reload.
                        changes: Option.match(checkpoint, {
                          onNone: () => [],
                          onSome: (checkpointId) => [{ checkpointId, of: { _tag: "Turn" } } as const]
                        })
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
              { ...request.viewer, threadId: request.threadId, locale: request.locale },
              { threadId: request.threadId },
              (emit, session) => turn(request, emit, session, state),
              persist
            )
          })

        /**
         * A cart change waits for a tap only when it lowers, which takes `mode: "set"`. One proposed
         * before there was a mode meant the same, and would otherwise be filled in and change nothing.
         */
        const asProposed = ({ input, tool }: ProposedAction): ProposedAction =>
          tool === "silpo_sync_cart"
            ? { tool, input: Option.match(asObject(input), { onNone: () => input, onSome: withMode }) }
            : { tool, input }

        const apply = (
          viewer: ChatViewer,
          proposal: ProposedAction,
          cardId: Option.Option<ChatCardId> = Option.none()
        ): Stream.Stream<AgentEvent> => {
          // The cards this tap claimed, which keep the checkpoint of its call for Undo after a reload.
          let claimedCards: readonly ChatCardId[] = []
          return events(
            viewer,
            {},
            (emit, session) =>
              Effect.gen(function* () {
                // Claimed before it runs, so that a second tap, here or elsewhere, applies nothing.
                const claimed = yield* Effect.flatMap(
                  stored(threads.claimProposal(viewer, proposal, cardId)),
                  (found) => Effect.fromOption(found, () => stop("actionFailed", "the proposal is no longer waiting"))
                )
                claimedCards = claimed.cardIds
                const action = asProposed(claimed.action)
                const release = stored(threads.releaseProposals(viewer, claimed.cardIds))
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
                    yield* release
                    yield* stop("actionFailed", `${tool.name} ${outcome}`)
                  }
                }
              }).pipe(
                Effect.timeoutOrElse({
                  duration: limits.turnTimeout,
                  orElse: () => Effect.fail(stop("timedOut", "the action reached its time limit"))
                })
              ),
            (checkpoint) =>
              Option.match(checkpoint, {
                onNone: () => Effect.void,
                onSome: (checkpointId) =>
                  stored(threads.recordApplied(viewer, claimedCards, checkpointId)).pipe(
                    Effect.catch((error) =>
                      Effect.logError("A tapped change's checkpoint was not kept", {
                        reason: error.reason,
                        detail: error.detail
                      })
                    )
                  )
              })
          )
        }

        return AgentRuntime.of({ run, apply })
      })
    )

  static readonly layer = AgentRuntime.layerWith(defaultTurnLimits)
}
