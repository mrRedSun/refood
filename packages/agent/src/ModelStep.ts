import { OpenAiLanguageModel } from "@effect/ai-openai-compat"
import type { AgentFailure } from "@refood/domain"
import { strictModeHolds, type ToolDefinition } from "@refood/mcp-server"
import { Clock, Data, Duration, Effect, Option, Schema, Stream } from "effect"
import { AiError, type LanguageModel, type Prompt, type Response, Tool, type Toolkit } from "effect/ai"
import { diagnose } from "./Diagnosis.ts"
import { modelFailureOf } from "./ModelFailure.ts"
import { PreferFallback, ResponseOverflow, withModelSession } from "./ModelProvider.ts"
import { textBefore, watchRepetition } from "./Repetition.ts"

// One step of a turn: a model call that is watched while it streams, and asked once more when it
// comes to nothing (docs/ARCHITECTURE.md, "packages/agent").

export interface StepLimits {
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
  /** One model call, however much it shows. */
  readonly stepTimeout: Duration.Duration
}

/**
 * The tools as a step offers them: described to the model, and resolved by the loop itself. A tool
 * is strict only where its schema keeps strict mode's rules (`strictModeHolds`).
 */
export const modelTool = (tool: Pick<ToolDefinition, "name" | "chatDescription" | "inputSchema">) =>
  Tool.dynamic(tool.name, { description: tool.chatDescription, parameters: tool.inputSchema }).annotate(
    Tool.Strict,
    strictModeHolds(tool.inputSchema)
  )

export type ModelTools = Record<string, ReturnType<typeof modelTool>>

export interface ToolRequest {
  readonly id: string
  readonly name: string
  readonly params: unknown
}

/** What a step said and asks for. */
export interface StepAnswer<A> {
  readonly text: string
  readonly calls: readonly ToolRequest[]
  /** What became of the calls that were handled as their arguments arrived, by call id. */
  readonly early: ReadonlyMap<string, A>
}

/** Where a step's words go. */
export interface Voice {
  /** How far the turn's reply has got. */
  readonly length: () => number
  /** Keeps `text` as what was said since the reply was `from` long, and shows nothing. */
  readonly rewrite: (from: number, text: string) => void
  readonly say: (text: string) => Effect.Effect<void>
}

/** A call the step handles while the model is still writing, once its arguments are whole. */
export interface EarlyTool<A> {
  readonly name: string
  /** `shows` is called before anything reaches the Member. */
  readonly handle: (callId: string, params: unknown, shows: () => void) => Effect.Effect<A>
}

/** What is told of the calls while their arguments are still being written. */
export interface Drafting {
  /** A model call starts, the second attempt included. */
  readonly begin: () => void
  /** The arguments so far. True once nothing more is wanted of them. */
  readonly read: (call: { readonly id: string; readonly name: string; readonly text: string }) => Effect.Effect<boolean>
}

export interface StepRequest<A> {
  readonly model: LanguageModel.LanguageModel
  readonly prompt: Prompt.Prompt
  readonly toolkit: Toolkit.WithHandler<ModelTools>
  readonly sessionId: string
  readonly limits: StepLimits
  readonly voice: Voice
  /** Whether the turn has shown a card. */
  readonly hasCards: () => boolean
  /**
   * Holds the text back until the step is over, and drops it when the step calls tools: after a
   * refused call, what comes before the next one is the model talking about the correction.
   */
  readonly holdText: boolean
  readonly early: EarlyTool<A>
  /** "none" for a step that may only answer; the tools stay described, as the calls before name them. */
  readonly toolChoice?: "none"
  readonly drafting: Drafting
  /** Takes every attempt's tokens, so the turn's limit counts the ones that came to nothing too. */
  readonly spent: (tokens: number) => void
}

/** Why an attempt came to nothing. */
class Fault extends Data.TaggedError("Fault")<{
  readonly reason: AgentFailure
  /** For the log only: codes and counts, never what was said or read. */
  readonly detail: string
  /** Whether asking again may help. */
  readonly again: boolean
}> {}

/** Ends the stream of a model that has started to repeat itself. */
class Repeating extends Data.TaggedError("Repeating")<{
  readonly where: "text" | "arguments" | "reasoning"
  /** Where the repetition begins, in the step's text. */
  readonly from: number
}> {}

/**
 * What a provider refuses the same way the next time. A spent allowance or rate limit has already
 * been retried, and has gone to the fallback when there is one.
 */
const final: ReadonlySet<AiError.AiErrorReason["_tag"]> = new Set([
  "QuotaExhaustedError",
  "RateLimitError",
  "AuthenticationError",
  "InvalidRequestError",
  "InvalidUserInputError",
  "ContentPolicyError"
])

const modelFault = (error: AiError.AiError | Schema.SchemaError): Fault => {
  const tag = AiError.isAiError(error) ? error.reason._tag : undefined
  return new Fault({
    // Without an `AiError` the answer could not be read.
    reason: AiError.isAiError(error) ? modelFailureOf(error) : "modelBroken",
    // For the compat client this is a response body it could not read or decode as a stream.
    detail: `${diagnose(error)}${tag === "InvalidOutputError" ? ", reading the response body" : ""}`,
    again: tag === undefined || !final.has(tag)
  })
}

/** The arguments of a call once they have all arrived: an object that parses is complete. */
export const completeArguments = (text: string): Option.Option<unknown> =>
  text.trimEnd().endsWith("}") ? Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))(text) : Option.none()

const sentenceEnd = /[.!?…]["»”')\]*_]*$/u

/** A photo's share of a prompt, whatever its file weighs; the live model counts 900 to 1,700. */
const photoTokens = 1500

/** About what a call that reported no usage took: four characters a token, and each photo whole. */
const estimatedTokens = (prompt: Prompt.Prompt, answered: number): number => {
  let photos = 0
  const text = JSON.stringify(prompt.content, (_, value: unknown) => {
    if (value instanceof Uint8Array) {
      photos += 1
      return ""
    }
    return value
  })
  return Math.ceil((text.length + answered) / 4) + photos * photoTokens
}

/** One model call, watched. Nothing it showed is left in doubt: `shown` says whether it did. */
const attemptStep = <A>(request: StepRequest<A>, step: string) => {
  const { limits, voice } = request
  const spokenFrom = voice.length()
  const seen: {
    shown: boolean
    spoken: boolean
    text: string
    size: number
    used: number | undefined
    /** When the last part was dealt with, and whether one is being dealt with now. */
    heardAt: number
    busy: boolean
    overflowed: boolean
  } = { shown: false, spoken: false, text: "", size: 0, used: undefined, heardAt: 0, busy: false, overflowed: false }
  const calls: ToolRequest[] = []
  const early = new Map<string, A>()
  /** Calls still being written, by id. One has `params` once its arguments are whole. */
  const arriving = new Map<
    string,
    {
      name: string
      text: string
      params: Option.Option<unknown>
      /** Whether `drafting` has had what it wanted. */
      drafted: boolean
      watch: ReturnType<typeof watchRepetition>
    }
  >()
  const textWatch = watchRepetition()
  const reasoningWatch = watchRepetition()
  let finish: Response.FinishReason | undefined

  /** Says more of the step's text, set apart from what earlier steps said. */
  const speak = (delta: string): Effect.Effect<void> => {
    if (seen.spoken) {
      return voice.say(delta)
    }
    if (seen.text.trim() === "") {
      return Effect.void
    }
    seen.spoken = true
    seen.shown = true
    return voice.say(`${voice.length() > 0 ? "\n\n" : ""}${seen.text.trimStart()}`)
  }

  const readText = (delta: string): Effect.Effect<void, Repeating> => {
    seen.text += delta
    seen.size += delta.length
    const from = textWatch.add(delta)
    if (from !== undefined) {
      return Effect.fail(new Repeating({ where: "text", from }))
    }
    return request.holdText ? Effect.void : speak(delta)
  }

  const readArguments = (id: string, delta: string): Effect.Effect<void, Repeating> => {
    seen.size += delta.length
    const call = arriving.get(id)
    if (call === undefined) {
      return Effect.void
    }
    if (call.watch.add(delta) !== undefined) {
      return Effect.fail(new Repeating({ where: "arguments", from: seen.text.length }))
    }
    call.text += delta
    const drafted = call.drafted
      ? Effect.void
      : Effect.map(request.drafting.read({ id, name: call.name, text: call.text }), (done) => {
          call.drafted = done
        })
    const before = call.params
    call.params = completeArguments(call.text)
    // Each one is handled as soon as its own arguments are whole, not when the answer ends.
    if (call.name !== request.early.name || Option.isSome(before) || Option.isNone(call.params)) {
      return drafted
    }
    const params = call.params.value
    return drafted.pipe(
      Effect.andThen(
        Effect.suspend(() =>
          request.early.handle(id, params, () => {
            seen.shown = true
          })
        )
      ),
      Effect.map((answer) => void early.set(id, answer))
    )
  }

  const read = (part: Response.StreamPart<ModelTools, "deferred">): Effect.Effect<void, Fault | Repeating> => {
    if (part.type === "text-delta") {
      return readText(part.delta)
    }
    if (part.type === "reasoning-delta") {
      seen.size += part.delta.length
      return reasoningWatch.add(part.delta) === undefined
        ? Effect.void
        : Effect.fail(new Repeating({ where: "reasoning", from: seen.text.length }))
    }
    if (part.type === "tool-params-delta") {
      return readArguments(part.id, part.delta)
    }
    if (part.type === "tool-params-start") {
      arriving.set(part.id, {
        name: part.name,
        text: "",
        params: Option.none(),
        drafted: false,
        watch: watchRepetition()
      })
    }
    if (part.type === "tool-call") {
      arriving.delete(part.id)
      calls.push({ id: part.id, name: part.name, params: part.params })
    }
    if (part.type === "finish") {
      finish = part.reason
      const input = part.usage.inputTokens.total
      const output = part.usage.outputTokens.total
      seen.used = input === undefined || output === undefined ? undefined : input + output
    }
    return part.type === "error"
      ? Effect.fail(
          new Fault({
            reason: "modelBroken",
            detail: `error in the stream: ${diagnose(part.error)}`,
            again: true
          })
        )
      : Effect.void
  }

  const fault = (reason: AgentFailure, detail: string, again = true) => new Fault({ reason, detail, again })

  /** Checks a stream that ended by itself. */
  const ended = Effect.suspend(() => {
    // A cut off or blocked answer is not finished, and its tool calls may be incomplete.
    if (finish === undefined || finish === "length" || finish === "content-filter") {
      return Effect.fail(
        fault("replyIncomplete", `${step} finished with ${finish ?? "nothing"}`, finish !== "content-filter")
      )
    }
    // Ending on silence would leave the Member with nothing and no reason why.
    if (calls.length === 0 && seen.text.trim() === "" && !request.hasCards()) {
      return Effect.fail(fault("replyIncomplete", `${step} said nothing`))
    }
    const answer: StepAnswer<A> = { text: seen.text, calls, early }
    // Held text is said only when it is the answer, not a preamble to more calls.
    return Effect.as(request.holdText && calls.length === 0 ? speak("") : Effect.void, answer)
  })

  /** Keeps what came before a repetition, and ends the turn's answer there when it was complete. */
  const repeated = ({ from, where }: Repeating): Effect.Effect<StepAnswer<A>, Fault> =>
    Effect.gen(function* () {
      const kept = where === "text" ? textBefore(seen.text, from) : seen.text.trimEnd()
      seen.text = kept
      if (seen.spoken) {
        voice.rewrite(spokenFrom, kept.trim() === "" ? "" : `${spokenFrom > 0 ? "\n\n" : ""}${kept.trimStart()}`)
      }
      const complete = where === "text" && !callOpen() && (request.hasCards() || sentenceEnd.test(kept))
      yield* Effect.logWarning("A repeating answer was cut", { where, complete })
      if (!complete) {
        yield* fault("replyIncomplete", `${step} repeated itself in its ${where}`)
      }
      if (request.holdText) {
        yield* speak("")
      }
      const answer: StepAnswer<A> = { text: kept, calls: [], early }
      return answer
    })

  /** Whether a call is still being written. */
  const callOpen = () => [...arriving.values()].some((call) => Option.isNone(call.params))

  /** How long a silence may last before what has arrived is the whole answer; undefined when it is not. */
  const patience = (): Duration.Duration | undefined => {
    if (callOpen()) {
      return undefined
    }
    if (arriving.size > 0 || calls.length > 0) {
      return limits.stallTimeout
    }
    return sentenceEnd.test(seen.text.trimEnd()) ? limits.textStallTimeout : undefined
  }

  /**
   * A provider may stop sending once the answer is written, with no finish reason and only keep-alive
   * comments, which are no parts. This ends such a step with what arrived, and closes the stream.
   */
  const stalled = Effect.sleep("500 millis").pipe(
    Effect.andThen(Clock.currentTimeMillis),
    Effect.map((now) => {
      const wait = patience()
      return !seen.busy && wait !== undefined && now - seen.heardAt >= Duration.toMillis(wait)
    }),
    Effect.repeat({ until: (over) => over }),
    Effect.andThen(
      Effect.suspend(() => {
        for (const [id, call] of arriving) {
          if (Option.isSome(call.params)) {
            calls.push({ id, name: call.name, params: call.params.value })
          }
        }
        arriving.clear()
        finish = calls.length > 0 ? "tool-calls" : "stop"
        return Effect.logInfo("A stalled answer was ended", { calls: calls.length })
      })
    )
  )

  const heard = (part: Response.StreamPart<ModelTools, "deferred">) =>
    Effect.suspend(() => {
      seen.busy = true
      return read(part)
    }).pipe(
      Effect.andThen(Clock.currentTimeMillis),
      Effect.map((now) => {
        seen.heardAt = now
        seen.busy = false
      })
    )

  const unshown = Effect.sleep(limits.unshownTimeout).pipe(
    Effect.andThen(
      Effect.suspend(() =>
        seen.shown ? Effect.never : Effect.fail(fault("modelSilent", `${step} showed nothing in time`))
      )
    )
  )

  const answered = request.model
    .streamText({
      prompt: request.prompt,
      toolkit: request.toolkit,
      disableToolCallResolution: true,
      toolChoice: request.toolChoice ?? "auto",
      toolCallValidation: "deferred"
    })
    .pipe(
      Stream.mapError(modelFault),
      Stream.timeoutOrElse({
        duration: limits.silenceTimeout,
        orElse: () => Stream.fail(fault("modelSilent", `${step} went silent`))
      }),
      Stream.runForEach(heard),
      Effect.raceFirst(stalled),
      Effect.provideService(ResponseOverflow, () => {
        seen.overflowed = true
      }),
      withModelSession(request.sessionId),
      OpenAiLanguageModel.withConfigOverride({ max_output_tokens: limits.maxOutputTokens }),
      Effect.andThen(ended),
      Effect.catchTag("Repeating", repeated),
      // The client reports a response it could not read to the end without saying why.
      Effect.mapError((failed) =>
        seen.overflowed
          ? fault(failed.reason, `${failed.detail}, the response went past the size limit`, failed.again)
          : failed
      ),
      Effect.raceFirst(unshown),
      Effect.timeoutOrElse({
        duration: limits.stepTimeout,
        orElse: () => Effect.fail(fault("modelSilent", `${step} timed out`))
      }),
      Effect.ensuring(
        Effect.suspend(() => {
          // A provider that reports no usage is counted by length, so the limit still holds.
          const tokens = seen.used ?? estimatedTokens(request.prompt, seen.size)
          request.spent(tokens)
          return Effect.logDebug("A model call ends", { step, tokens })
        })
      )
    )

  const run = Effect.andThen(
    Effect.suspend(() => {
      request.drafting.begin()
      return Effect.logDebug("A model call starts")
    }),
    answered
  )

  return { run, shown: () => seen.shown }
}

/**
 * Asks the model once, and once more, from the fallback model when there is one, when that came to
 * nothing: no answer, silence, a breakdown or the output limit used up. Never after the Member was
 * shown anything, so nothing appears or happens twice.
 */
export const askModel = <A>(request: StepRequest<A>, step: number): Effect.Effect<StepAnswer<A>, Fault> =>
  Effect.suspend(() => {
    const first = attemptStep(request, `step ${String(step)}`)
    return first.run.pipe(
      Effect.catchTag("Fault", (fault) =>
        fault.again && !first.shown()
          ? Effect.logWarning("A model call is asked again", { detail: fault.detail }).pipe(
              Effect.andThen(Effect.suspend(() => attemptStep(request, `step ${String(step)}, second attempt`).run)),
              Effect.provideService(PreferFallback, true)
            )
          : Effect.fail(fault)
      )
    )
  })
