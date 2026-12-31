import { quoteClose, quoteOpen } from "@refood/agent"
import { RecipeText } from "@refood/domain"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { LanguageModel, type Response } from "effect/ai"

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .map((part: unknown) =>
        typeof part === "object" && part !== null && "text" in part && typeof part.text === "string" ? part.text : ""
      )
      .join("")
  }
  return ""
}

const decodeText = (json: string) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(RecipeText))(json).pipe(Effect.orDie)

/** The JSON between the quote markers of the user message. */
const quoted = (user: string): string => {
  const start = user.indexOf(quoteOpen)
  const end = user.indexOf(quoteClose)
  return start === -1 || end === -1 ? "" : user.slice(start + quoteOpen.length, end).trim()
}

/** One call the model received, as the suite checks it. */
export interface ModelCall {
  readonly tools: number
  readonly text: RecipeText
}

/** What the model streams for one call of an agent turn or Ask Chef. */
export type Script = Stream.Stream<Response.StreamPartEncoded>

const finish = (reason: Response.FinishReason): Response.StreamPartEncoded => ({
  type: "finish",
  reason,
  usage: {
    inputTokens: { total: 10, uncached: 10, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 10, text: undefined, reasoning: undefined }
  }
})

/** The model answers with `text`. */
export const says = (text: string): Script =>
  Stream.make<readonly Response.StreamPartEncoded[]>(
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: text },
    { type: "text-end", id: "t" },
    finish("stop")
  )

/** The model calls one tool. */
export const callsTool = (name: string, params: unknown): Script =>
  Stream.make<readonly Response.StreamPartEncoded[]>(
    { type: "tool-call", id: `call_${name}`, name, params },
    finish("tool-calls")
  )

/** One streamed call the model received: its whole prompt as JSON, and how many tools it had. */
export interface StreamedCall {
  readonly prompt: string
  readonly tools: number
}

/**
 * A `LanguageModel` that translates by looking each line up in `dictionary`, and records every
 * call. A line missing from the dictionary is a defect, so a test cannot pass on text it did not
 * script. `hold` makes the next call wait until `release` is called, for the shutdown test. `script`
 * queues what the next streamed calls answer, and `extract` what the next import reads.
 */
export const scriptedModel = (dictionary: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const calls: ModelCall[] = []
    const streamed: StreamedCall[] = []
    const scripts: Script[] = []
    const extractions: unknown[] = []
    let held = Option.none<{
      readonly started: Deferred.Deferred<undefined>
      readonly release: Deferred.Deferred<undefined>
    }>()

    const translate = (line: string) =>
      Effect.fromOption(Option.fromNullishOr(dictionary[line]), () => `No scripted translation for "${line}"`).pipe(
        Effect.orDie
      )

    const answer = (text: RecipeText) =>
      Effect.gen(function* () {
        const title = text.title === undefined ? undefined : yield* translate(text.title)
        // The seeded Recipes have no notes or step titles, so each line is just its name or its text.
        const ingredients =
          text.ingredients === undefined
            ? undefined
            : yield* Effect.forEach(text.ingredients, (line) =>
                Effect.map(translate(line.name), (name) => ({ name }))
              )
        const steps =
          text.steps === undefined
            ? undefined
            : yield* Effect.forEach(text.steps, (line) => Effect.map(translate(line.text), (step) => ({ text: step })))
        return {
          ...(title === undefined ? {} : { title }),
          ...(text.details === undefined ? {} : { details: {} }),
          ...(ingredients === undefined ? {} : { ingredients }),
          ...(steps === undefined ? {} : { steps })
        }
      })

    const waitIfHeld = Effect.suspend(() => {
      if (Option.isNone(held)) {
        return Effect.void
      }
      const { started, release } = held.value
      held = Option.none()
      return Effect.andThen(Deferred.succeed(started, undefined), Deferred.await(release))
    })

    const layer = Layer.effect(
      LanguageModel.LanguageModel,
      LanguageModel.make({
        generateText: (options) =>
          Effect.gen(function* () {
            if (options.responseFormat.type === "json" && options.responseFormat.objectName === "recipe") {
              const extraction = yield* Effect.fromOption(
                Option.fromNullishOr(extractions.shift()),
                () => new Error("No scripted extraction is left")
              ).pipe(Effect.orDie)
              yield* waitIfHeld
              return [{ type: "text" as const, text: JSON.stringify(extraction) }]
            }
            const user = options.prompt.content
              .filter((message) => message.role === "user")
              .map((message) => textOf(message.content))
              .join("\n")
            const text = yield* decodeText(quoted(user))
            calls.push({ tools: options.tools.length, text })
            yield* waitIfHeld
            return [{ type: "text" as const, text: JSON.stringify(yield* answer(text)) }]
          }),
        streamText: (options) =>
          Stream.suspend(() => {
            streamed.push({ prompt: JSON.stringify(options.prompt.content), tools: options.tools.length })
            return scripts.shift() ?? Stream.die(new Error("No scripted answer is left"))
          })
      })
    )

    /** Makes the next call wait. `started` completes once it arrives; `release` lets it answer. */
    const hold = Effect.gen(function* () {
      const started = yield* Deferred.make<undefined>()
      const release = yield* Deferred.make<undefined>()
      held = Option.some({ started, release })
      return { started: Deferred.await(started), release: Deferred.succeed(release, undefined) }
    })

    const script = (...next: readonly Script[]) => {
      scripts.push(...next)
    }
    const extract = (extraction: unknown) => {
      extractions.push(extraction)
    }

    return { layer, calls, streamed, hold, script, extract }
  })
