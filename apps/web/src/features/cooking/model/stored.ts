// How the cooking in progress is written to the device and read back. Pure.
import { Locale, RecipeId, RecipeRevisionId, Servings } from "@refood/domain"
import { Option, Schema } from "effect"
import { parseWeek } from "../../plan/week.ts"
import { expired, kitchenReducer, type InProgress } from "./kitchen.ts"

const Millis = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const StoredTimerState = Schema.TaggedUnion({
  Idle: { durationMs: Millis },
  Running: { durationMs: Millis, endsAt: Millis },
  Paused: { durationMs: Millis, remainingMs: Millis }
})

const Stored = Schema.Struct({
  format: Schema.Literal(2),
  touchedAt: Millis,
  recipeId: RecipeId,
  revisionId: RecipeRevisionId,
  title: Schema.String,
  locale: Locale,
  cues: Schema.Array(Schema.String),
  initialServings: Servings,
  plan: Schema.NullOr(Schema.String),
  step: Index,
  servings: Servings,
  checked: Schema.Array(Index),
  timers: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      step: Index,
      state: StoredTimerState,
      finishedAt: Schema.NullOr(Millis)
    })
  )
})

const Text = Schema.fromJsonString(Stored)
const encode = Schema.encodeSync(Text)
const decode = Schema.decodeUnknownOption(Text)

export const encodeCooking = ({ dish, session, touchedAt }: InProgress): string =>
  encode({
    format: 2,
    touchedAt,
    ...dish,
    plan: Option.getOrNull(dish.plan),
    step: session.step,
    servings: session.servings,
    checked: [...session.checked],
    timers: Object.values(session.timers).map((timer) => ({
      ...timer,
      finishedAt: Option.getOrNull(timer.finishedAt)
    }))
  })

/**
 * The cooking `text` holds, if it is readable and recent. A timer that ran out while the page was away
 * comes back already seen as finished, so it does not ring now.
 */
export const restoreCooking = (text: string, now: number): Option.Option<InProgress> =>
  decode(text).pipe(
    Option.map((stored): InProgress => {
      const { recipeId, revisionId, title, locale, cues, initialServings } = stored
      return {
        dish: {
          recipeId,
          revisionId,
          title,
          locale,
          cues,
          initialServings,
          plan: parseWeek(stored.plan)
        },
        session: {
          step: Math.min(stored.step, Math.max(0, cues.length - 1)),
          stepCount: cues.length,
          servings: stored.servings,
          checked: new Set(stored.checked),
          timers: Object.fromEntries(
            stored.timers
              .filter((timer) => timer.step < cues.length)
              .map((timer) => [timer.id, { ...timer, finishedAt: Option.fromNullOr(timer.finishedAt) }])
          )
        },
        touchedAt: stored.touchedAt
      }
    }),
    Option.filter((cooking) => !expired(cooking, now)),
    // Through the reducer, which marks what has run out meanwhile.
    (restored) => kitchenReducer(restored, { _tag: "Ticked", now })
  )
