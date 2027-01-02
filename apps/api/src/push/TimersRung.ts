import { type MemberId, type TimerEnd, timerEndKey } from "@refood/domain"
import { Clock, Context, Duration, Effect, Layer } from "effect"

/** Longer than a notice waits for it. */
const keptMs = Duration.toMillis(Duration.minutes(1))
/** More than any Member's devices ring in that time. */
const mostPerMember = 100

interface Rung {
  readonly end: string
  readonly sessionHash: string
  readonly at: number
}

/**
 * Which browsers rang a timer with refood in view, by their own word, so that they are not told of
 * it again. It is this process's memory: what a restart forgets is one notification too many.
 */
export class TimersRung extends Context.Service<
  TimersRung,
  {
    readonly confirm: (memberId: MemberId, sessionHash: string, end: TimerEnd) => Effect.Effect<void>
    /** The sessions of the Member's that rang at this end. */
    readonly sessions: (memberId: MemberId, end: TimerEnd) => Effect.Effect<readonly string[]>
  }
>()("@refood/api/TimersRung") {
  static readonly layer = Layer.sync(TimersRung, () => {
    const rung = new Map<MemberId, readonly Rung[]>()
    return TimersRung.of({
      confirm: (memberId, sessionHash, end) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          for (const [member, all] of rung) {
            const kept = all.filter(({ at }) => now - at < keptMs)
            if (kept.length === 0) rung.delete(member)
            else rung.set(member, kept)
          }
          const mine = [...(rung.get(memberId) ?? []), { end: timerEndKey(end), sessionHash, at: now }]
          rung.set(memberId, mine.slice(-mostPerMember))
        }),
      sessions: (memberId, end) =>
        Effect.sync(() => {
          const key = timerEndKey(end)
          return (rung.get(memberId) ?? []).flatMap((one) => (one.end === key ? [one.sessionHash] : []))
        })
    })
  })
}
