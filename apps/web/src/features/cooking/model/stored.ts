// What of a CookingSession outlives the page, and when it may be taken up again. Pure.
import { RecipeRevisionId, Servings } from "@refood/domain"
import { Option, Schema } from "effect"
import { sessionReducer, startSession, type Session } from "./session.ts"

/**
 * How long after its last change, or after its last running timer ends, a session is still taken up.
 * Longer than the pause in any one meal's cooking, and short enough that the next meal starts clean.
 */
export const sessionLifetimeMs = 6 * 60 * 60 * 1000

const Millis = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const StoredTimerState = Schema.TaggedUnion({
  Idle: { durationMs: Millis },
  Running: { durationMs: Millis, endsAt: Millis },
  Paused: { durationMs: Millis, remainingMs: Millis }
})

const StoredSession = Schema.Struct({
  format: Schema.Literal(1),
  revisionId: RecipeRevisionId,
  savedAt: Millis,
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

const Text = Schema.fromJsonString(StoredSession)
const encode = Schema.encodeSync(Text)
const decode = Schema.decodeUnknownOption(Text)

/** Whether there is anything to come back to: a session as it began is not worth keeping. */
export const hasProgress = (session: Session, initialServings: Servings): boolean =>
  session.step > 0 ||
  session.servings !== initialServings ||
  session.checked.size > 0 ||
  Object.keys(session.timers).length > 0

export const encodeSession = (session: Session, revisionId: RecipeRevisionId, now: number): string =>
  encode({
    format: 1,
    revisionId,
    savedAt: now,
    step: session.step,
    servings: session.servings,
    checked: [...session.checked],
    timers: Object.values(session.timers).map((timer) => ({
      ...timer,
      finishedAt: Option.getOrNull(timer.finishedAt)
    }))
  })

/**
 * The session `text` holds, if it is readable, recent and of the revision being cooked. A timer that
 * ran out while the page was away comes back already seen as finished, so it does not ring now.
 */
export const restoreSession = (
  text: string,
  cooking: { readonly revisionId: RecipeRevisionId; readonly stepCount: number; readonly now: number }
): Option.Option<Session> =>
  decode(text).pipe(
    Option.filter((stored) => {
      const ends = stored.timers.flatMap((timer) => (timer.state._tag === "Running" ? [timer.state.endsAt] : []))
      const lastActive = Math.max(stored.savedAt, ...ends)
      return stored.revisionId === cooking.revisionId && cooking.now - lastActive <= sessionLifetimeMs
    }),
    Option.map((stored) => {
      const session: Session = {
        ...startSession(cooking.stepCount, stored.servings),
        checked: new Set(stored.checked),
        timers: Object.fromEntries(
          stored.timers
            .filter((timer) => timer.step < cooking.stepCount)
            .map((timer) => [timer.id, { ...timer, finishedAt: Option.fromNullOr(timer.finishedAt) }])
        )
      }
      // Through the reducer, which holds the step to the method's length and marks what has run out.
      const placed = sessionReducer(session, { _tag: "WentTo", step: stored.step })
      return sessionReducer(placed, { _tag: "Ticked", now: cooking.now })
    })
  )
