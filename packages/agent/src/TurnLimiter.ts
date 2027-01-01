// How many chat turns and Ask Chef questions one Member may have the model answer.
import {
  type Bucket,
  type BucketLimit,
  fullBucket,
  type MemberId,
  refill,
  takeToken,
  type TurnRefusal
} from "@refood/domain"
import { Clock, Context, Effect, Layer, Option, Ref, type Scope, Stream } from "effect"

/**
 * Each chat turn and each Ask Chef question calls the model, so one Member could use up its
 * allowance for everyone. Turns and questions share one allowance per Member:
 *
 * - `concurrent` of them at once, across the web app's tabs and devices.
 * - A burst of `recent.capacity`, then `recent.refillPerHour` an hour.
 *
 * The counts live in the memory of the process that runs the turns, so a restart refills them, and
 * the api and the Telegram bot each count on their own.
 */
export interface TurnAllowance {
  readonly concurrent: number
  readonly recent: BucketLimit
}

export const defaultTurnAllowance: TurnAllowance = { concurrent: 2, recent: { capacity: 30, refillPerHour: 60 } }

interface Allowance {
  readonly running: number
  readonly bucket: Bucket
}

/** Members kept before idle ones with a full bucket are dropped; one dropped comes back the same. */
const maxMembers = 10_000

export class TurnLimiter extends Context.Service<
  TurnLimiter,
  {
    /**
     * Starts one turn or question of the Member's, until the scope closes, or says why not. A
     * refused one takes nothing from the allowance.
     */
    readonly enter: (memberId: MemberId) => Effect.Effect<Option.Option<TurnRefusal>, never, Scope.Scope>
  }
>()("@refood/agent/TurnLimiter") {
  static readonly make = (limits: TurnAllowance) =>
    Effect.gen(function* () {
      const members = yield* Ref.make(new Map<MemberId, Allowance>())

      const idle = (allowance: Allowance, now: number) =>
        allowance.running === 0 && refill(allowance.bucket, limits.recent, now).tokens >= limits.recent.capacity

      const take = (memberId: MemberId) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Ref.modify(members, (current): readonly [Option.Option<TurnRefusal>, Map<MemberId, Allowance>] => {
            const allowance = current.get(memberId) ?? { running: 0, bucket: fullBucket(limits.recent, now) }
            if (allowance.running >= limits.concurrent) {
              return [Option.some("turnsRunning"), current]
            }
            const outcome = takeToken([{ bucket: allowance.bucket, limit: limits.recent }], now)
            if (outcome._tag === "Limited") {
              return [Option.some("turnsLimited"), current]
            }
            const next = new Map(current)
            next.set(memberId, { running: allowance.running + 1, bucket: outcome.buckets[0] ?? allowance.bucket })
            if (next.size > maxMembers) {
              for (const [id, kept] of next) {
                if (idle(kept, now)) {
                  next.delete(id)
                }
              }
            }
            return [Option.none(), next]
          })
        )

      const leave = (memberId: MemberId) =>
        Ref.update(members, (current) => {
          const allowance = current.get(memberId)
          if (allowance === undefined) {
            return current
          }
          const next = new Map(current)
          next.set(memberId, { ...allowance, running: Math.max(0, allowance.running - 1) })
          return next
        })

      const enter = (memberId: MemberId) =>
        Effect.acquireRelease(take(memberId), (refusal) => (Option.isNone(refusal) ? leave(memberId) : Effect.void))

      return TurnLimiter.of({ enter })
    })

  static readonly layerWith = (limits: TurnAllowance) => Layer.effect(TurnLimiter, TurnLimiter.make(limits))

  static readonly layer = TurnLimiter.layerWith(defaultTurnAllowance)
}

/**
 * The events of one turn or question, run only within the Member's allowance; refused, a stream of
 * the one element that says why. The place stays taken until the stream ends, however it ends.
 */
export const withinTurnLimits = <A, E, R>(
  limiter: TurnLimiter["Service"],
  memberId: MemberId,
  events: Stream.Stream<A, E, R>,
  refused: (reason: TurnRefusal) => A
): Stream.Stream<A, E, R> =>
  Stream.unwrap(
    Effect.map(limiter.enter(memberId), (refusal) =>
      Option.match(refusal, {
        onNone: () => events,
        onSome: (reason) =>
          Stream.fromEffect(
            Effect.as(Effect.logInfo("turn refused").pipe(Effect.annotateLogs({ reason })), refused(reason))
          )
      })
    )
  )
