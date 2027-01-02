// How the timers of a finishing guide are written to the device and read back. Pure.
import { RecipeRevisionId, type Servings } from "@refood/domain"
import { Option, Schema } from "effect"
import { lapsed } from "../cooking/model/kitchen.ts"
import { sessionReducer, startSession, type Session } from "../cooking/model/session.ts"
import { Millis, StoredTimers, storeTimers, takeTimers } from "../cooking/model/storedTimers.ts"

const Stored = Schema.Struct({
  format: Schema.Literal(1),
  revisionId: RecipeRevisionId,
  touchedAt: Millis,
  timers: StoredTimers
})

const Text = Schema.fromJsonString(Stored)
const encode = Schema.encodeSync(Text)
const decode = Schema.decodeUnknownOption(Text)

export const encodeFinishing = (timers: Session["timers"], revisionId: RecipeRevisionId, touchedAt: number): string =>
  encode({ format: 1, revisionId, touchedAt, timers: storeTimers(timers) })

/**
 * The guide with the timers `text` holds, if they are readable, recent and of the revision being
 * finished. One that ran out while the page was away comes back already seen as finished, so it does
 * not ring now.
 */
export const restoreFinishing = (
  text: string,
  guide: {
    readonly revisionId: RecipeRevisionId
    readonly stepCount: number
    readonly servings: Servings
    readonly now: number
  }
): Option.Option<Session> =>
  decode(text).pipe(
    Option.filter((stored) => stored.revisionId === guide.revisionId),
    Option.map((stored) => ({ timers: takeTimers(stored.timers, guide.stepCount), touchedAt: stored.touchedAt })),
    Option.filter(({ timers, touchedAt }) => !lapsed(timers, touchedAt, guide.now)),
    Option.map(({ timers }) =>
      sessionReducer({ ...startSession(guide.stepCount, guide.servings), timers }, { _tag: "Ticked", now: guide.now })
    )
  )
