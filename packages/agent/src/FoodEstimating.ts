import { FoodEstimator, FoodEstimatorUnavailable, type FoodQuestion, type RawEstimate } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { withModelSession } from "./ModelProvider.ts"
import { quote, quotingRule } from "./Quoting.ts"

// `FoodEstimator` as one model call without tools for several foods. A food's name is outside text,
// so it is quoted data, and an answer holds numbers and positions only.

export const foodInstructions = [
  "You give the usual nutrition of single foods, for a recipe app in Ukraine.",
  quotingRule,
  "The quoted data is a JSON array of foods, each with its number and its name in English or Ukrainian.",
  "A name may say a state or a fat content in brackets, which the figures are for. Otherwise take the food as it is",
  "usually bought: raw meat and vegetables, dry grains, pulses and pasta.",
  "Answer for every food, with its number and:",
  "kcal, proteinG, fatG, carbsG: per 100 g of the edible food. Carbohydrate includes sugars.",
  "gramsPerPiece: what one piece, slice or unit of it typically weighs, or null if it is not counted in pieces.",
  "gramsPerMl: what 1 ml of it weighs (water 1, oil 0.92, flour 0.55, honey 1.4), or null if it is never measured by volume.",
  "negligible: true only for a seasoning so little of which is used that a pinch has no energy.",
  "When the name is not a food, or you do not know the food, give null for kcal, proteinG, fatG and carbsG.",
  "Never guess a food from a part of its name."
].join(" ")

const Figure = Schema.NullOr(Schema.Finite)
const FoodAnswer = Schema.Struct({
  foods: Schema.Array(
    Schema.Struct({
      food: Schema.Int,
      kcal: Figure,
      proteinG: Figure,
      fatG: Figure,
      carbsG: Figure,
      gramsPerPiece: Figure,
      gramsPerMl: Figure,
      negligible: Schema.Boolean
    })
  )
})

/** The longest one call may take, its retries included. */
const patience = "45 seconds"

/**
 * Each call is its own job with a fresh `x-opencode-session`. Logs carry the count and the reason,
 * never a name.
 */
export const FoodEstimatorLive: Layer.Layer<
  FoodEstimator,
  never,
  LanguageModel.LanguageModel | SecureRandom.SecureRandom
> = Layer.effect(
  FoodEstimator,
  Effect.gen(function* () {
    const model = yield* LanguageModel.LanguageModel
    const random = yield* SecureRandom.SecureRandom

    const unavailable = (kind: FoodEstimatorUnavailable["reason"], reason: string, cause: unknown) =>
      Effect.logWarning("Food estimates failed").pipe(
        Effect.annotateLogs({ reason }),
        Effect.andThen(Effect.fail(new FoodEstimatorUnavailable({ reason: kind, cause })))
      )

    const estimate = Effect.fn("FoodEstimator.estimate")(function* (questions: readonly FoodQuestion[]) {
      const session = yield* Effect.orDie(random.uuidV4())
      const { value } = yield* model
        .generateObject({
          objectName: "food_figures",
          schema: FoodAnswer,
          prompt: [
            { role: "system", content: foodInstructions },
            { role: "user", content: quote(questions.map(({ name }, index) => ({ food: index + 1, name }))) }
          ]
        })
        .pipe(
          withModelSession(session),
          Effect.timeout(patience),
          Effect.catchTags({
            AiError: (error) =>
              unavailable(
                error.reason._tag === "InvalidOutputError" || error.reason._tag === "StructuredOutputError"
                  ? "unreadable"
                  : "unreachable",
                error.reason._tag,
                error
              ),
            TimeoutError: (error) => unavailable("unreachable", "Timeout", error)
          })
        )
      return questions.map((_, index): Option.Option<RawEstimate> =>
        Option.fromUndefinedOr(value.foods.find((entry) => entry.food === index + 1))
      )
    })

    return FoodEstimator.of({ estimate })
  })
)
