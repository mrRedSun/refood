// What of a MealPrep only this device knows: which one it follows, the timers inside a step, and what
// was already put away. Written to the device and read back. Pure.
import { MealPrepId, MealPrepRevisionId, PrepPlace } from "@refood/domain"
import { Option, Schema } from "effect"
import { lapsed } from "../../cooking/model/kitchen.ts"
import type { Session } from "../../cooking/model/session.ts"
import { Index, Millis, StoredTimers, storeTimers, takeTimers } from "../../cooking/model/storedTimers.ts"
import type { Placed } from "./storing.ts"

export interface OnDevice {
  readonly id: MealPrepId
  /** What was put away and timed belongs to these steps and foods. */
  readonly revisionId: MealPrepRevisionId
  readonly timers: Session["timers"]
  readonly placed: readonly Placed[]
  /** Its last change here, or the end of its last timer when that is later. */
  readonly touchedAt: number
}

const Stored = Schema.Struct({
  format: Schema.Literal(1),
  id: MealPrepId,
  revisionId: MealPrepRevisionId,
  touchedAt: Millis,
  timers: StoredTimers,
  placed: Schema.Array(Schema.Struct({ dish: Index, food: Index, place: PrepPlace }))
})
const Text = Schema.fromJsonString(Stored)
const encode = Schema.encodeSync(Text)
const decode = Schema.decodeUnknownOption(Text)

export const encodeDevice = ({ timers, ...rest }: OnDevice): string =>
  encode({ format: 1, ...rest, timers: storeTimers(timers) })

/** None when it is unreadable, or was left alone for so long that it is no longer being cooked. */
export const restoreDevice = (text: string, now: number): Option.Option<OnDevice> =>
  decode(text).pipe(
    Option.map(({ id, revisionId, touchedAt, timers, placed }) => ({
      id,
      revisionId,
      touchedAt,
      placed,
      timers: takeTimers(timers, Infinity)
    })),
    Option.filter(({ timers, touchedAt }) => !lapsed(timers, touchedAt, now))
  )
