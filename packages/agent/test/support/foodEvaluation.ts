import { FoodEstimator, type FoodQuestion, foodSubject, judgeEstimate, referenceFoods } from "@refood/domain"
import { Array as Arr, Effect, Option } from "effect"

// Asks the real model for foods the built-in list lacks, as the api's background job does, and
// prints one line per food: its name, what came back, and whether code accepts it.

export const foods: readonly string[] = [
  "miso paste",
  "tahini halva",
  "kimchi",
  "tempeh",
  "edamame pods",
  "gochujang",
  "fish sauce",
  "panko breadcrumbs",
  "harissa paste",
  "dashi stock",
  "yuzu juice",
  "mascarpone cream",
  "jackfruit in brine",
  "nutritional yeast",
  "Worcestershire sauce",
  "натто",
  "аджика",
  "бринза овеча",
  "чурчхела",
  "ікра щуки",
  "тюлька солона",
  "ряжанка топлена з вершками",
  "паста з фісташок",
  "сироватка молочна",
  "черемшина мелена",
  "пастила яблучна",
  "солод житній",
  "суміш прованських трав",
  "гриби шиїтаке сушені",
  "сметана 42 % (домашня)"
]

const perCall = 15

export const questionsFor = (names: readonly string[]): readonly FoodQuestion[] =>
  names.map((name) => foodSubject({ name }, referenceFoods))

/** Every food, `perCall` to a call, both calls at once. A failed call is a line per food that says so. */
export const evaluateFoods = (print: (line: string) => void) =>
  Effect.gen(function* () {
    const estimator = yield* FoodEstimator
    yield* Effect.forEach(
      Arr.chunksOf(questionsFor(foods), perCall),
      (chunk) =>
        estimator.estimate(chunk).pipe(
          Effect.map((answers) =>
            chunk.map(({ name }, index) => {
              const answer = Option.flatten(Option.fromUndefinedOr(answers[index]))
              const verdict = judgeEstimate(answer)
              const came = Option.match(answer, { onNone: () => "no answer", onSome: (raw) => JSON.stringify(raw) })
              return `${name} | ${came} | ${verdict._tag === "Accepted" ? "accepted" : `refused: ${verdict.reason}`}`
            })
          ),
          Effect.catchTag("FoodEstimatorUnavailable", ({ reason }) =>
            Effect.succeed(chunk.map(({ name }) => `${name} | no answer | the model was ${reason}`))
          ),
          Effect.map((lines) => {
            lines.forEach(print)
          })
        ),
      { concurrency: 2, discard: true }
    )
  })
