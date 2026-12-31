import { quoteClose, quoteOpen } from "@refood/agent"
import { RecipeText } from "@refood/domain"
import { Deferred, Effect, Layer, Option, Schema, Stream } from "effect"
import { LanguageModel } from "effect/ai"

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

/**
 * A `LanguageModel` that translates by looking each line up in `dictionary`, and records every
 * call. A line missing from the dictionary is a defect, so a test cannot pass on text it did not
 * script. `hold` makes the next call wait until `release` is called, for the shutdown test.
 */
export const scriptedModel = (dictionary: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const calls: ModelCall[] = []
    let held = Option.none<{
      readonly started: Deferred.Deferred<undefined>
      readonly release: Deferred.Deferred<undefined>
    }>()

    const translate = (line: string) =>
      Effect.fromOption(Option.fromNullishOr(dictionary[line]), () => `No scripted translation for "${line}"`).pipe(
        Effect.orDie
      )
    const translateAll = (lines: readonly string[] | undefined) =>
      lines === undefined ? Effect.succeed(undefined) : Effect.forEach(lines, translate)

    const answer = (text: RecipeText) =>
      Effect.gen(function* () {
        const title = text.title === undefined ? undefined : yield* translate(text.title)
        const ingredients = yield* translateAll(text.ingredients)
        const steps = yield* translateAll(text.steps)
        return {
          ...(title === undefined ? {} : { title }),
          ...(ingredients === undefined ? {} : { ingredients }),
          ...(steps === undefined ? {} : { steps })
        }
      })

    const layer = Layer.effect(
      LanguageModel.LanguageModel,
      LanguageModel.make({
        generateText: (options) =>
          Effect.gen(function* () {
            const user = options.prompt.content
              .filter((message) => message.role === "user")
              .map((message) => textOf(message.content))
              .join("\n")
            const text = yield* decodeText(quoted(user))
            calls.push({ tools: options.tools.length, text })
            if (Option.isSome(held)) {
              const { started, release } = held.value
              held = Option.none()
              yield* Deferred.succeed(started, undefined)
              yield* Deferred.await(release)
            }
            return [{ type: "text" as const, text: JSON.stringify(yield* answer(text)) }]
          }),
        streamText: () => Stream.empty
      })
    )

    /** Makes the next call wait. `started` completes once it arrives; `release` lets it answer. */
    const hold = Effect.gen(function* () {
      const started = yield* Deferred.make<undefined>()
      const release = yield* Deferred.make<undefined>()
      held = Option.some({ started, release })
      return { started: Deferred.await(started), release: Deferred.succeed(release, undefined) }
    })

    return { layer, calls, hold }
  })
