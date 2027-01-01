import type { Options, SDKUserMessage } from "@anthropic-ai/claude-agent-sdk"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { CallToolRequestSchema, type CallToolResult, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js"
import { AgentEvent } from "@refood/domain"
import { Clock, Data, Deferred, Duration, Effect, FiberSet, Option, Redacted, Semaphore } from "effect"
import type { Prompt } from "effect/ai"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { ClaudeSettings } from "./ChefEngineSettings.ts"
import type { ClaudeCode } from "./ClaudeCode.ts"
import { type ClaudeFailure, failureOf } from "./ClaudeFailure.ts"
import { type ClaudeMessage, readClaudeMessage } from "./ClaudeMessages.ts"
import { claudePrompt, type ClaudePromptParts } from "./ClaudePrompt.ts"
import { type Outcome, stop, type SuggestionAnswer, type TurnDesk, type TurnStopped } from "./Engine.ts"
import { completeArguments, type ToolRequest } from "./ModelStep.ts"
import { closingWords, notRun, readsAtOnce } from "./OpenCodeEngine.ts"
import { textBefore, watchRepetition } from "./Repetition.ts"
import { suggestToolName } from "./Suggestion.ts"
import { closingNote, type Limit, outOfTime, reachedLimit } from "./TurnBudget.ts"

// The engine over the Claude Agent SDK. The SDK runs the loop in a Claude Code process, which has
// none of Claude Code's own tools, reads nothing from disk and reaches refood only through an
// in-process MCP server. Every call that server takes goes through the turn's own `answer`, so the
// same rules stand in front of it as for the other engine.

/** A tool as Claude is offered it. */
export interface ClaudeTool {
  readonly name: string
  readonly description: string
  /** JSON Schema of the arguments, with an object root. */
  readonly inputSchema: Readonly<Record<string, unknown>>
  readonly readOnly: boolean
}

export type ClaudeEnding =
  | { readonly _tag: "Answered" }
  /** Claude could not finish. `done` holds the calls it made, for the engine that goes on. */
  | {
      readonly _tag: "GaveUp"
      readonly failure: ClaudeFailure
      readonly done: readonly Prompt.MessageEncoded[]
    }

const serverName = "refood"
/** Claude Code compacts a turn's session as it nears this many tokens, and not the model's whole window. */
const autoCompactWindow = 250_000
const prefix = `mcp__${serverName}__`

class GaveUp extends Data.TaggedError("GaveUp")<{ readonly failure: ClaudeFailure }> {}

const broken = (detail: string) => new GaveUp({ failure: { _tag: "Broken", detail } })

/** Whether the calls of one model call run, decided by the first of them to be handled. */
type Verdict = "run" | "overLimit" | "pastTheLast"

/** Calls of one model call. All of them run, or none. */
interface Batch {
  readonly ids: readonly string[]
  readonly answered: Map<string, { readonly call: ToolRequest; readonly outcome: Outcome; readonly result: string }>
  readonly text: string
}

/** A call whose arguments are being written. */
interface Draft {
  readonly id: string
  readonly name: string
  readonly written: string
}

/** How far the model call being read has got. */
interface Heard {
  text: string
  spoke: boolean
  over: boolean
}

/** The model call being read. */
interface Reading extends Heard {
  /** Where its words begin in the reply. */
  readonly from: number
  /** Holds the words back until the call is over, and drops them when it calls tools. */
  readonly held: boolean
  readonly inputTokens: number
  /** Calls to refood's tools, by their place in the answer. */
  readonly calls: Map<number, Draft>
  readonly textWatch: ReturnType<typeof watchRepetition>
  readonly argumentsWatch: ReturnType<typeof watchRepetition>
  readonly thinkingWatch: ReturnType<typeof watchRepetition>
}

const userMessage = (content: ClaudePromptParts["content"]): AsyncIterable<SDKUserMessage> => ({
  async *[Symbol.asyncIterator]() {
    yield await Promise.resolve<SDKUserMessage>({
      type: "user",
      parent_tool_use_id: null,
      message: { role: "user", content }
    })
  }
})

/** Empty directories of the turn's own, removed with it: nothing is read from or left on disk. */
const sandbox = Effect.acquireRelease(
  Effect.tryPromise({
    try: async () => {
      const root = await mkdtemp(join(tmpdir(), "refood-claude-"))
      const paths = { root, cwd: join(root, "cwd"), config: join(root, "config"), tmp: join(root, "tmp") }
      await Promise.all([paths.cwd, paths.config, paths.tmp].map((path) => mkdir(path)))
      return paths
    },
    catch: () => broken("no temporary directory")
  }),
  ({ root }) =>
    Effect.tryPromise(() => rm(root, { recursive: true, force: true, maxRetries: 3 })).pipe(
      Effect.catch(() => Effect.logWarning("A Claude session's directory was not removed"))
    )
)

type Sandbox = Effect.Success<typeof sandbox>

/**
 * The process's whole environment. Nothing of the server's is passed on, so no secret of refood's
 * but the Claude key reaches it.
 */
const environment = (
  settings: ClaudeSettings,
  key: Redacted.Redacted,
  paths: Sandbox,
  maxOutputTokens: number
): Record<string, string> => ({
  PATH: settings.path,
  HOME: paths.config,
  CLAUDE_CONFIG_DIR: paths.config,
  TMPDIR: paths.tmp,
  CLAUDE_CODE_TMPDIR: paths.tmp,
  ANTHROPIC_API_KEY: Redacted.value(key),
  ...Option.match(settings.baseUrl, { onNone: () => ({}), onSome: (url) => ({ ANTHROPIC_BASE_URL: url }) }),
  ...Option.match(settings.caCertificates, {
    onNone: () => ({}),
    onSome: (path) => ({ NODE_EXTRA_CA_CERTS: path })
  }),
  // Anything Claude Code asks beside the chef's own calls goes to the same model.
  ANTHROPIC_DEFAULT_HAIKU_MODEL: settings.model,
  CLAUDE_AGENT_SDK_CLIENT_APP: serverName,
  // Bare mode: no hooks, plugins, memory or environment notes of Claude Code's in the prompt.
  CLAUDE_CODE_SIMPLE: "1",
  CLAUDE_CODE_ATTRIBUTION_HEADER: "0",
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: "1",
  // A second, unstreamed request would answer where nothing is listening.
  CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
  CLAUDE_CODE_MAX_RETRIES: "2",
  CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(maxOutputTokens),
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(autoCompactWindow),
  CLAUDE_CODE_MAX_TOOL_USE_CONCURRENCY: String(readsAtOnce),
  // refood's descriptions and results are longer than Claude Code's defaults for MCP.
  CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH: "20000",
  MAX_MCP_OUTPUT_TOKENS: "100000",
  ENABLE_TOOL_SEARCH: "false",
  DISABLE_AUTOUPDATER: "1"
})

/** The options of one answer. No built-in tool, no setting from disk, and no session is kept. */
const options = (
  settings: ClaudeSettings,
  desk: TurnDesk,
  parts: { readonly system: string; readonly server: McpServer; readonly abort: AbortController },
  paths: Sandbox,
  env: Record<string, string>
): Options => ({
  model: settings.model,
  effort: settings.effort,
  systemPrompt: parts.system,
  tools: [],
  settingSources: [],
  skills: [],
  plugins: [],
  mcpServers: { [serverName]: { type: "sdk", name: serverName, instance: parts.server } },
  strictMcpConfig: true,
  allowedTools: [`${prefix}*`],
  permissionMode: "dontAsk",
  persistSession: false,
  includePartialMessages: true,
  maxTurns: Math.max(1, desk.limits.maxSteps - desk.tally.steps),
  abortController: parts.abort,
  cwd: paths.cwd,
  env
})

/**
 * Answers a turn with Claude. It ends in `GaveUp` when Claude cannot, so that the other engine can,
 * and fails only as the turn itself would.
 */
export const claudeAnswer = (claude: ClaudeCode["Service"], settings: ClaudeSettings, tools: readonly ClaudeTool[]) => {
  const offered = new Map(tools.map((tool) => [tool.name, tool]))
  const listed = tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: { ...tool.inputSchema, type: "object" as const },
    annotations: { readOnlyHint: tool.readOnly },
    // Without this Claude Code may keep a tool back until the model searches for it.
    _meta: { "anthropic/alwaysLoad": true }
  }))

  const answer = (desk: TurnDesk, key: Redacted.Redacted) =>
    Effect.gen(function* () {
      const { limits, tally, voice } = desk
      const batches: Batch[] = []
      const verdicts = new Map<Batch, Verdict>()
      /** What a call waits for: the whole model call it is part of, or none when that never ends. */
      const ready = new Map<string, Deferred.Deferred<Option.Option<Batch>>>()
      const readyFor = (id: string) => {
        const found = ready.get(id) ?? Deferred.makeUnsafe<Option.Option<Batch>>()
        ready.set(id, found)
        return found
      }
      /** Suggestions handled as soon as their arguments were whole, by call id. */
      const early = new Map<string, SuggestionAnswer>()
      let reading: Reading | undefined
      /** Calls whose card has its place, by id. */
      const placed = new Set<string>()
      let stopReason = Option.none<string>()
      let resetsAt = Option.none<number>()
      /** The next model call is the turn's last: no call in it runs. */
      let closing: Option.Option<{ readonly after: number; readonly from: number }> = Option.none()
      const halt = yield* Deferred.make<undefined>()
      let running = 0
      let heardAt = yield* Clock.currentTimeMillis
      const heard = Effect.map(Clock.currentTimeMillis, (now) => {
        heardAt = now
      })

      // One permit for a call that only reads, all of them for one that changes something.
      const lock = yield* Semaphore.make(readsAtOnce)

      /** What the limits say once a batch has run: whether the next model call is the last. */
      const closeIfSpent = Effect.fnUntraced(function* (overCallLimit: boolean) {
        const limit = overCallLimit
          ? Option.some<Limit>("toolCalls")
          : reachedLimit(
              {
                step: tally.steps + 1,
                toolCalls: tally.toolCalls,
                tokens: tally.tokens,
                lastStepTokens: tally.lastStepTokens,
                elapsedMillis: yield* desk.elapsed
              },
              limits
            )
        if (Option.isNone(limit)) {
          return false
        }
        if (Option.isNone(closing)) {
          closing = Option.some({ after: tally.steps, from: voice.length() })
          yield* Effect.logInfo("A turn reached a limit", { limit: limit.value, step: tally.steps + 1 })
        }
        return true
      })

      const judge = (batch: Batch, late: boolean): Verdict => {
        if (Option.isSome(closing) && tally.steps > closing.value.after) {
          return "pastTheLast"
        }
        if (late || tally.toolCalls + batch.ids.length > limits.maxToolCalls) {
          return "overLimit"
        }
        tally.toolCalls += batch.ids.length
        return "run"
      }
      const decide = Effect.fnUntraced(function* (batch: Batch) {
        const late = outOfTime(yield* desk.elapsed, limits)
        const verdict = verdicts.get(batch) ?? judge(batch, late)
        verdicts.set(batch, verdict)
        return verdict
      })

      /** One call from the model, through the turn's rules. */
      const handle = (call: ToolRequest, previous: Effect.Effect<void>) =>
        Effect.gen(function* () {
          const batch = yield* Deferred.await(readyFor(call.id)).pipe(
            Effect.timeoutOrElse({ duration: limits.toolTimeout, orElse: () => Effect.succeedNone })
          )
          if (Option.isNone(batch)) {
            return { outcome: "failed", result: "Not run: the model's answer broke off." } as const
          }
          const verdict = yield* decide(batch.value)
          const shown = early.get(call.id)
          const done = (outcome: Outcome, result: string) => {
            batch.value.answered.set(call.id, { call, outcome, result })
            return { outcome, result }
          }
          const isLast = batch.value.ids.at(-1) === call.id
          if (verdict !== "run") {
            yield* previous
            const closes = yield* closeIfSpent(verdict === "overLimit")
            if (verdict === "pastTheLast" && isLast) {
              // The model was told to answer and called again, so the turn ends here.
              yield* Deferred.succeed(halt, undefined)
            }
            // A suggestion handled as it arrived is already on screen.
            const text = shown?.result ?? notRun
            return done(shown?.outcome ?? "failed", closes && isLast ? `${text}\n\n${closingNote}` : text)
          }
          yield* desk.emit(AgentEvent.cases.ToolStarted.make({ callId: call.id, tool: call.name }))
          const permits = offered.get(call.name)?.readOnly === true ? 1 : readsAtOnce
          const given = yield* lock.withPermits(permits)(desk.answer(call, early))
          // Cards and finished calls are shown in the order the calls were asked.
          yield* previous
          if (given.place !== undefined) {
            yield* given.place
          }
          yield* desk.emit(
            AgentEvent.cases.ToolFinished.make({
              callId: call.id,
              tool: call.name,
              outcome: given.outcome,
              ...(given.changes === undefined ? {} : { changes: given.changes })
            })
          )
          yield* desk.progress
          const closes = isLast && (yield* closeIfSpent(false))
          return done(given.outcome, closes ? `${given.result}\n\n${closingNote}` : given.result)
        })

      const run = yield* FiberSet.makeRuntimePromise()
      /** Resolves once every call taken so far has been answered. */
      let tail = yield* Deferred.make<undefined>()
      yield* Deferred.succeed(tail, undefined)

      const server = new McpServer({ name: serverName, version: "1" }, { capabilities: { tools: {} } })
      server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: listed }))
      server.server.setRequestHandler(CallToolRequestSchema, (request, extra): Promise<CallToolResult> => {
        const given = request.params._meta?.["claudecode/toolUseId"]
        const id = typeof given === "string" ? given : String(extra.requestId)
        const call = { id, name: request.params.name, params: request.params.arguments ?? {} }
        const previous = Deferred.await(tail)
        const finished = Deferred.makeUnsafe<undefined>()
        tail = finished
        running += 1
        return run(
          handle(call, previous).pipe(
            Effect.map(({ outcome, result }): CallToolResult => ({
              content: [{ type: "text", text: result }],
              isError: outcome !== "succeeded"
            })),
            Effect.ensuring(
              Effect.suspend(() => {
                running -= 1
                ready.delete(id)
                return Effect.andThen(heard, Deferred.succeed(finished, undefined))
              })
            )
          )
        )
      })

      const paragraph = () => (voice.length() > 0 ? "\n\n" : "")

      /** Says more of the model call's words, set apart from what was said before. */
      const speak = (delta: string): Effect.Effect<void> => {
        const current = reading
        if (current === undefined) {
          return Effect.void
        }
        if (current.spoke) {
          return voice.say(delta)
        }
        if (current.text.trim() === "") {
          return Effect.void
        }
        reading = { ...current, spoke: true }
        return voice.say(`${paragraph()}${current.text.trimStart()}`)
      }

      /** Keeps what came before a repetition, and ends the answer there when it was whole. */
      const repeated = (current: Reading, where: "text" | "arguments" | "thinking", from: number) =>
        Effect.gen(function* () {
          const kept = where === "text" ? textBefore(current.text, from) : current.text.trimEnd()
          if (current.spoke) {
            voice.rewrite(
              current.from,
              kept.trim() === "" ? "" : `${current.from > 0 ? "\n\n" : ""}${kept.trimStart()}`
            )
          }
          const complete =
            where === "text" && current.calls.size === 0 && (desk.hasCards() || /[.!?…]["»”')\]*_]*$/u.test(kept))
          yield* Effect.logWarning("A repeating answer was cut", { where, complete })
          if (!complete) {
            yield* stop("replyIncomplete", `claude repeated itself in its ${where}`)
          }
          yield* Deferred.succeed(halt, undefined)
        })

      /** Places a Recipe's card once its title is written, and shows it once the whole of it is. */
      const written = (call: Draft) =>
        Effect.gen(function* () {
          if (
            !placed.has(call.id) &&
            (yield* desk.drafting.read({ id: call.id, name: call.name, text: call.written }))
          ) {
            placed.add(call.id)
          }
          if (call.name !== suggestToolName || early.has(call.id)) {
            return
          }
          const params = completeArguments(call.written)
          if (Option.isSome(params)) {
            early.set(call.id, yield* desk.suggest(call.id, params.value, () => undefined))
          }
        })

      /** The model call is whole: its calls can be judged together. */
      const endCall = Effect.suspend(() => {
        const current = reading
        if (current === undefined || current.over) {
          return Effect.void
        }
        reading = { ...current, over: true }
        const ids = [...current.calls.values()].map((call) => call.id)
        const batch: Batch = { ids, answered: new Map(), text: current.text }
        if (ids.length > 0) {
          batches.push(batch)
        }
        return Effect.forEach(ids, (id) => Deferred.succeed(readyFor(id), Option.some(batch)), { discard: true }).pipe(
          // Held words are said only when they are the answer, not a preamble to more calls.
          Effect.andThen(current.held && ids.length === 0 ? speak("") : Effect.void)
        )
      })

      const read = (message: ClaudeMessage): Effect.Effect<void, GaveUp | TurnStopped> => {
        const current = reading
        switch (message._tag) {
          case "Init":
            // Closed by default: a session that offers anything of Claude Code's own is not used.
            return message.tools.every((tool) => tool.startsWith(prefix))
              ? Effect.void
              : Effect.fail(broken("the session offered tools of its own"))
          case "MessageStart": {
            // One that never ended is asked again, so its words go.
            if (current !== undefined && !current.over && current.spoke) {
              voice.rewrite(current.from, "")
            }
            tally.steps += 1
            stopReason = Option.none()
            desk.drafting.begin()
            reading = {
              from: voice.length(),
              held: desk.takeCorrecting(),
              text: "",
              spoke: false,
              over: false,
              inputTokens: message.inputTokens,
              calls: new Map(),
              textWatch: watchRepetition(),
              argumentsWatch: watchRepetition(),
              thinkingWatch: watchRepetition()
            }
            return Effect.void
          }
          case "ToolStart":
            if (current !== undefined && message.name.startsWith(prefix)) {
              const name = message.name.slice(prefix.length)
              current.calls.set(message.index, { id: message.id, name, written: "" })
            }
            return Effect.void
          case "ArgumentsDelta": {
            const call = current?.calls.get(message.index)
            if (current === undefined || call === undefined) {
              return Effect.void
            }
            const longer = { ...call, written: call.written + message.json }
            current.calls.set(message.index, longer)
            return current.argumentsWatch.add(message.json) === undefined
              ? written(longer)
              : repeated(current, "arguments", current.text.length)
          }
          case "TextDelta": {
            if (current === undefined) {
              return Effect.void
            }
            reading = { ...current, text: current.text + message.text }
            const from = reading.textWatch.add(message.text)
            if (from !== undefined) {
              return repeated(reading, "text", from)
            }
            return reading.held ? Effect.void : speak(message.text)
          }
          case "ThinkingDelta":
            return current?.thinkingWatch.add(message.text) !== undefined
              ? repeated(current, "thinking", current.text.length)
              : Effect.void
          case "MessageDelta":
            stopReason = message.stopReason
            if (current !== undefined) {
              tally.lastStepTokens = current.inputTokens + message.outputTokens
              tally.tokens += tally.lastStepTokens
            }
            return Effect.logDebug("A model call ends", { step: tally.steps, tokens: tally.lastStepTokens })
          case "MessageStop":
            return endCall
          case "Allowance":
            resetsAt = message.resetsAt
            return message.refused ? Effect.fail(new GaveUp({ failure: { _tag: "Limit", resetsAt } })) : Effect.void
          case "Retrying":
            // A spent allowance is not worth waiting for while another engine can answer.
            return message.error === "rate_limit"
              ? Effect.fail(new GaveUp({ failure: { _tag: "Limit", resetsAt } }))
              : Effect.void
          case "Refused":
            return message.error === "max_output_tokens"
              ? Effect.fail(stop("replyIncomplete", "claude used up its output limit"))
              : Effect.fail(new GaveUp({ failure: failureOf(Option.some(message.error), Option.none(), resetsAt) }))
          case "Result":
            return finished(message)
          case "Other":
            return Effect.void
        }
      }

      const finished = (result: Extract<ClaudeMessage, { readonly _tag: "Result" }>) =>
        Effect.gen(function* () {
          // The SDK's own cap on model calls, a backstop behind the limit above.
          if (result.subtype === "error_max_turns") {
            yield* desk.stopped
            return
          }
          if (result.failed || result.subtype !== "success") {
            yield* new GaveUp({ failure: failureOf(Option.none(), result.status, resetsAt) })
          }
          yield* endCall
          if (Option.exists(stopReason, (reason) => reason === "max_tokens" || reason === "refusal")) {
            yield* stop("replyIncomplete", `claude finished with ${Option.getOrElse(stopReason, () => "")}`)
          }
        })

      /** What an answer still needs to be said in words. */
      const lastWords = Effect.suspend(() => {
        // The last step said nothing, so refood says how far the turn got.
        if (Option.isSome(closing) && voice.length() === closing.value.from) {
          return desk.stopped
        }
        if (voice.length() > 0) {
          return Effect.void
        }
        return desk.hasCards() ? desk.add(closingWords[desk.locale]) : Effect.fail(broken("said nothing"))
      })

      const prompt = claudePrompt(desk.messages)
      const paths = yield* sandbox
      const abort = yield* Effect.acquireRelease(
        Effect.sync(() => new AbortController()),
        (controller) =>
          Effect.sync(() => {
            controller.abort()
          })
      )
      const session = yield* Effect.acquireRelease(
        Effect.try({
          try: () =>
            claude.query({
              prompt: userMessage(prompt.content),
              options: options(
                settings,
                desk,
                { system: prompt.system, server, abort },
                paths,
                environment(settings, key, paths, limits.maxOutputTokens)
              )
            }),
          catch: () => broken("could not start")
        }),
        (started) =>
          Effect.sync(() => {
            started.close()
          })
      )

      /*
       * Read by hand, not as a `Stream`: closing a stream returns the SDK's generator, which waits for
       * the message it is waiting for, so a Stop would hang. An abandoned read ends with the process.
       */
      const consume = Effect.gen(function* () {
        const messages = session[Symbol.asyncIterator]()
        for (;;) {
          const next = yield* Effect.tryPromise({
            try: () => messages.next(),
            catch: () => broken("the session failed")
          })
          if (next.done === true) {
            yield* broken("ended without a result")
            return
          }
          const message = readClaudeMessage(next.value)
          yield* heard
          yield* read(message)
          if (message._tag === "Result") {
            return
          }
        }
      })

      /** A model that sends nothing, with no call of its own running, is not waited for. */
      const silence: Effect.Effect<never, GaveUp> = Effect.sleep("1 second").pipe(
        Effect.andThen(Clock.currentTimeMillis),
        Effect.repeat({
          until: (now) => running === 0 && now - heardAt >= Duration.toMillis(limits.unshownTimeout)
        }),
        Effect.andThen(Effect.fail(broken("went silent")))
      )

      /** Calls still running finish before anyone is told what was done. */
      const settled = Effect.suspend(() => {
        const waiting = [...ready.values()]
        return Effect.forEach(waiting, (deferred) => Deferred.succeed(deferred, Option.none()), { discard: true }).pipe(
          Effect.andThen(Effect.suspend(() => Deferred.await(tail)))
        )
      })

      const done = (): readonly Prompt.MessageEncoded[] =>
        batches.flatMap((batch): Prompt.MessageEncoded[] => {
          const answered = batch.ids.flatMap((id) => {
            const found = batch.answered.get(id)
            return found === undefined ? [] : [found]
          })
          return answered.length === 0
            ? []
            : [
                {
                  role: "assistant",
                  content: [
                    ...(batch.text === "" ? [] : [{ type: "text" as const, text: batch.text }]),
                    ...answered.map(({ call }) => ({
                      type: "tool-call" as const,
                      id: call.id,
                      name: call.name,
                      params: call.params
                    }))
                  ]
                },
                {
                  role: "tool",
                  content: answered.map(({ call, outcome, result }) => ({
                    type: "tool-result" as const,
                    id: call.id,
                    name: call.name,
                    isFailure: outcome !== "succeeded",
                    result
                  }))
                }
              ]
        })

      return yield* Effect.raceFirst(consume, silence).pipe(
        Effect.raceFirst(Deferred.await(halt)),
        // The process ends before the answer does, which may wait a while for photos.
        Effect.andThen(
          Effect.sync(() => {
            session.close()
            abort.abort()
          })
        ),
        Effect.andThen(lastWords),
        Effect.andThen(desk.conclude),
        Effect.as<ClaudeEnding>({ _tag: "Answered" }),
        Effect.catchTag("GaveUp", ({ failure }) =>
          Effect.map(settled, (): ClaudeEnding => ({ _tag: "GaveUp", failure, done: done() }))
        )
      )
    })

  return (desk: TurnDesk): Effect.Effect<ClaudeEnding, TurnStopped> =>
    Option.match(settings.apiKey, {
      onNone: () => Effect.succeed<ClaudeEnding>({ _tag: "GaveUp", failure: { _tag: "Setup" }, done: [] }),
      onSome: (key) =>
        answer(desk, key).pipe(
          Effect.scoped,
          // The sandbox or the process could not be had.
          Effect.catchTag("GaveUp", ({ failure }) =>
            Effect.succeed<ClaudeEnding>({ _tag: "GaveUp", failure, done: [] })
          )
        )
    })
}
