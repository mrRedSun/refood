import { FoodEstimateStore } from "@refood/db"
import {
  type EstimatedFood,
  FoodEstimator,
  type FoodQuestion,
  foodQuestions,
  foodSubject,
  judgeEstimate,
  referenceFoods,
  restAfter
} from "@refood/domain"
import { Cause, DateTime, Duration, Effect, Layer, Option, Ref } from "effect"

// The background job that has the model estimate the foods the reference list does not know
// (docs/ARCHITECTURE.md, "Food facts"). One call at most every `interval`, with `perCall` foods, and
// no more than `perDay` foods a day, so nobody waits for it and it cannot run away.

export const interval = Duration.minutes(5)
const perCall = 20
const perDay = 300
/** An estimate nothing has used for this long is forgotten. */
const unusedFor = Duration.days(90)

export type Round = "idle" | "asked" | "unanswered"

/** One call's worth of the foods still waiting. */
export const estimateRound = Effect.fn("FoodEstimates.round")(function* () {
  const store = yield* FoodEstimateStore
  const estimator = yield* FoodEstimator
  const now = yield* DateTime.now
  const ingredients = (yield* store.everyUse).flatMap((recipe) => recipe.ingredients)
  yield* store.used(
    [...new Set(ingredients.map((line) => foodSubject(line, referenceFoods).key))],
    now,
    DateTime.subtractDuration(now, unusedFor)
  )
  const questions = foodQuestions(ingredients, referenceFoods)
  const settled = yield* store.settled(
    questions.map(({ key }) => key),
    now
  )
  const waiting = questions.filter(({ key }) => !settled.has(key))
  const granted = yield* store.allow(Math.min(perCall, waiting.length), perDay, now)
  const batch = waiting.slice(0, granted)
  if (batch.length === 0) {
    return "idle" as const
  }
  return yield* estimator.estimate(batch).pipe(
    Effect.flatMap((answers) => {
      const judged = batch.map((question, index) => ({
        question,
        verdict: judgeEstimate(Option.flatten(Option.fromUndefinedOr(answers[index])))
      }))
      const accepted = judged.flatMap(({ question, verdict }): readonly EstimatedFood[] =>
        verdict._tag === "Accepted" ? [{ ...question, figures: verdict.figures }] : []
      )
      const refused = judged.flatMap(({ question, verdict }): readonly FoodQuestion[] =>
        verdict._tag === "Refused" ? [question] : []
      )
      return store
        .keep(accepted)
        .pipe(
          Effect.andThen(store.refuse(refused, now)),
          Effect.andThen(
            Effect.logInfo("estimated foods").pipe(
              Effect.annotateLogs({ accepted: accepted.length, refused: refused.length })
            )
          ),
          Effect.as("asked" as const)
        )
    }),
    Effect.catchTag("FoodEstimatorUnavailable", ({ reason }) =>
      // An answer nobody can read may be the foods' doing, so they wait and others are asked first.
      (reason === "unreadable" ? store.refuse(batch, now) : Effect.void).pipe(Effect.as("unanswered" as const))
    )
  )
})

/**
 * Runs `estimateRound` every `interval`, and rests longer after each call in a row that went
 * unanswered. A round that dies is logged by its kind alone, and the next one carries on.
 */
export const FoodEstimateSchedule = Layer.effectDiscard(
  Effect.gen(function* () {
    const unanswered = yield* Ref.make(0)
    const round = Effect.gen(function* () {
      const outcome = yield* estimateRound()
      const failures = yield* Ref.updateAndGet(unanswered, (count) => (outcome === "unanswered" ? count + 1 : 0))
      return failures === 0 ? interval : Duration.max(interval, restAfter(failures))
    }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterrupts(cause)
          ? Effect.interrupt
          : Effect.logWarning("estimating foods failed").pipe(Effect.as(interval))
      )
    )
    yield* Effect.sleep(interval).pipe(
      Effect.andThen(round),
      Effect.flatMap((pause) => Effect.sleep(Duration.subtract(pause, interval))),
      Effect.forever,
      Effect.forkScoped
    )
  })
)
