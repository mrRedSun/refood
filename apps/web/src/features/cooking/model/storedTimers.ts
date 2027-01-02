// How timers are written to the device and read back, whatever they belong to. Pure.
import { Option, Schema } from "effect"
import type { Session } from "./session.ts"

export const Millis = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
export const Index = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const StoredTimerState = Schema.TaggedUnion({
  Idle: { durationMs: Millis },
  Running: { durationMs: Millis, endsAt: Millis },
  Paused: { durationMs: Millis, remainingMs: Millis }
})

export const StoredTimers = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    step: Index,
    state: StoredTimerState,
    finishedAt: Schema.NullOr(Millis)
  })
)

export const storeTimers = (timers: Session["timers"]): typeof StoredTimers.Type =>
  Object.values(timers).map((timer) => ({ ...timer, finishedAt: Option.getOrNull(timer.finishedAt) }))

/** The timers of the steps there still are. */
export const takeTimers = (stored: typeof StoredTimers.Type, stepCount: number): Session["timers"] =>
  Object.fromEntries(
    stored
      .filter((timer) => timer.step < stepCount)
      .map((timer) => [timer.id, { ...timer, finishedAt: Option.fromNullOr(timer.finishedAt) }])
  )
