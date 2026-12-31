import { DateTime, Duration, Option, Schema } from "effect"
import { ChatCardId, RecipeId, RecipeRevisionId } from "./Ids.ts"

/** When a photo lookup that found nothing while a source was busy is tried again. Pure. */

/** What is still without its photo. */
export const PhotoTarget = Schema.TaggedUnion({
  /** A suggestion's card, and through it the Recipe saved from it. */
  Card: { cardId: ChatCardId },
  /** A Recipe the chef saved, as long as it stays at this revision. */
  Recipe: { recipeId: RecipeId, revisionId: RecipeRevisionId }
})
export type PhotoTarget = typeof PhotoTarget.Type

/** The pause before each later try. */
const pauses: readonly Duration.Duration[] = [
  Duration.minutes(2),
  Duration.minutes(5),
  Duration.minutes(20),
  Duration.hours(1),
  Duration.hours(4),
  Duration.hours(12)
]

/** No try is made later than this after the first lookup. */
const givenUpAfter = Duration.hours(24)

/** Whether a lookup claimed for its `attempts`th later try has none left. */
export const triesUsedUp = (attempts: number): boolean => attempts > pauses.length

/**
 * When to try again after `attempts` later tries, waiting at least as long as the paused sources
 * ask (`wait`). None once the tries or the time are used up.
 */
export const nextTry = (lookup: {
  readonly attempts: number
  readonly createdAt: DateTime.Utc
  readonly now: DateTime.Utc
  readonly wait: Duration.Duration
}): Option.Option<DateTime.Utc> => {
  const pause = pauses[lookup.attempts]
  if (pause === undefined) {
    return Option.none()
  }
  const due = DateTime.addDuration(lookup.now, Duration.max(pause, lookup.wait))
  return DateTime.isGreaterThan(due, DateTime.addDuration(lookup.createdAt, givenUpAfter))
    ? Option.none()
    : Option.some(due)
}
