// Cooking timers as far as a notification needs them: what a browser says of its own, what a
// MealPrep's progress says of the shared ones, and when a timer that ended is still worth telling of.
import { DateTime, Duration, Schema } from "effect"
import { MealPrepId } from "./Ids.ts"
import type { MealPrepContent, PrepProgress } from "./MealPrep.ts"
import { longestTimerSeconds } from "./MealPrep.ts"
import { clipText } from "./Text.ts"

const textOf = (limit: number) => Schema.String.check(Schema.isMaxLength(limit))

const cueLimit = 400
const dishLimit = 200
const shorter = (text: string, limit: number): string => clipText(text, limit, { measure: "utf16", ellipsis: "…" })

/** What ended, as a notification says it, in the words of the Recipe. */
export const TimerWords = Schema.Struct({
  /** What to do now. Empty where the step says nothing. */
  cue: textOf(cueLimit),
  /** The dish, or the dishes, it is for. Empty where nobody named them. */
  dish: textOf(dishLimit)
})
export type TimerWords = typeof TimerWords.Type

/** Clips what a Recipe says to what one notification holds. */
export const timerWords = (cue: string, dish: string): TimerWords => ({
  cue: shorter(cue, cueLimit),
  dish: shorter(dish, dishLimit)
})

/** A page of the web app: a path on its own origin, which no browser reads as another host. */
export const AppPath = Schema.String.check(Schema.isPattern(/^\/(?![/\\])[\x21-\x7e]*$/u), Schema.isMaxLength(1000))

/** Where in a browser a timer is kept, such as its CookingSession. Each place is reported apart. */
export const TimerSource = Schema.String.check(Schema.isPattern(/^[a-z]+(?:-[0-9a-zA-Z-]{1,80})?$/u))

const TimerKey = Schema.NonEmptyString.check(Schema.isMaxLength(200))

/** A timer that only one browser knows, running until `endsAt` by that browser's clock. */
export const BrowserTimer = Schema.Struct({
  key: TimerKey,
  endsAt: Schema.DateTimeUtcFromMillis,
  ...TimerWords.fields,
  /** The page that shows it. */
  path: AppPath
})
export type BrowserTimer = typeof BrowserTimer.Type

/** More than anyone cooks by at once. */
export const mostBrowserTimers = 40

/**
 * Every timer running in one place of a browser. A timer that is not in it was paused, stopped or
 * given another end. A report with a `revision` no higher than one already taken came late and
 * changes nothing. `sentAt` is the browser's own time, so that a clock that is wrong moves no timer.
 */
export const TimerReport = Schema.Struct({
  source: TimerSource,
  revision: Schema.Int.check(Schema.isGreaterThan(0)),
  sentAt: Schema.DateTimeUtcFromMillis,
  timers: Schema.Array(BrowserTimer).check(Schema.isMaxLength(mostBrowserTimers))
})
export type TimerReport = typeof TimerReport.Type

/** One end of one timer. The same timer with more time added has another end. */
export const TimerEnd = Schema.TaggedUnion({
  Browser: { source: TimerSource, key: TimerKey, endsAt: Schema.DateTimeUtcFromMillis },
  /** The timers of a MealPrep that end at this moment, wherever they were started. */
  MealPrep: { mealPrepId: MealPrepId, endsAt: Schema.DateTimeUtcFromMillis }
})
export type TimerEnd = typeof TimerEnd.Type

/** A name for the end, the same wherever it is spoken of. */
export const timerEndKey = (end: TimerEnd): string => {
  const at = String(DateTime.toEpochMillis(end.endsAt))
  switch (end._tag) {
    case "Browser":
      return `${end.source}/${end.key}/${at}`
    case "MealPrep":
      return `meal-prep/${end.mealPrepId}/${at}`
  }
}

/** After this nobody is told any more: the cook has looked by now, or the dish is past it. */
export const timerNoticeLimit = Duration.minutes(5)

/**
 * When a browser's timer ends by the server's clock. None for one that had already ended when it was
 * reported, or that runs for longer than any timer can.
 */
export const dueAt = (
  { endsAt }: Pick<BrowserTimer, "endsAt">,
  sentAt: DateTime.Utc,
  now: DateTime.Utc
): DateTime.Utc | undefined => {
  const leftMs = DateTime.toEpochMillis(endsAt) - DateTime.toEpochMillis(sentAt)
  return leftMs <= 0 || leftMs > longestTimerSeconds * 1000 ? undefined : DateTime.add(now, { milliseconds: leftMs })
}

const endsOf = (progress: PrepProgress): readonly DateTime.Utc[] =>
  progress.timers.flatMap(({ state }) => (state._tag === "Running" ? [state.endsAt] : []))

const isAt = (at: DateTime.Utc) => (other: DateTime.Utc) => DateTime.Equivalence(at, other)

/** The ends that a change to the progress brought: those of timers it started, resumed or moved. */
export const newPrepEnds = (before: PrepProgress, after: PrepProgress): readonly DateTime.Utc[] => {
  const known = endsOf(before)
  return endsOf(after).filter((at) => !known.some(isAt(at)))
}

/** What to say of each timer of a MealPrep that ends at this moment. */
export const prepWordsAt = (
  { dishes, steps }: Pick<MealPrepContent, "dishes" | "steps">,
  progress: PrepProgress,
  at: DateTime.Utc
): readonly { readonly step: number; readonly words: TimerWords }[] =>
  progress.timers.flatMap((clock) => {
    const step = steps[clock.step]
    if (step?.timer === undefined || clock.state._tag !== "Running" || !isAt(at)(clock.state.endsAt)) return []
    const names = step.dishes.flatMap((dish) => dishes[dish]?.name ?? [])
    return [{ step: clock.step, words: timerWords(step.timer.atEnd ?? step.timer.name, names.join(", ")) }]
  })
