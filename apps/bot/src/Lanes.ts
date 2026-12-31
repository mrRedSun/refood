import { Cause, Context, Deferred, Effect, FiberMap, Layer } from "effect"

export interface LaneLimits {
  /** Jobs waiting in one lane, besides the one running. */
  readonly maxQueued: number
  /** Lanes busy at once. */
  readonly maxLanes: number
}

export const defaultLaneLimits: LaneLimits = { maxQueued: 10, maxLanes: 500 }

interface Job {
  readonly owner: number
  readonly run: Effect.Effect<void>
  readonly cancelled: Deferred.Deferred<true>
}

/**
 * One fiber per lane: a lane's jobs run one at a time in the order they came, and lanes run side
 * by side. A lane exists only while it has work, and both its queue and their number are bounded.
 */
export class Lanes extends Context.Service<
  Lanes,
  {
    /** Queues the job, or returns false when the lane or the bot is full. */
    readonly submit: (lane: string, owner: number, job: Effect.Effect<void>) => Effect.Effect<boolean>
    /** Drops the owner's waiting jobs in the lane and interrupts the one that is running. */
    readonly cancel: (lane: string, owner: number) => Effect.Effect<void>
  }
>()("@refood/bot/Lanes") {
  static readonly layerWith = (limits: LaneLimits) =>
    Layer.effect(
      Lanes,
      Effect.gen(function* () {
        const fibers = yield* FiberMap.make<string>()
        const lanes = new Map<string, { waiting: readonly Job[]; running: Job | undefined }>()

        const drain = (key: string) =>
          Effect.gen(function* () {
            for (;;) {
              const lane = lanes.get(key)
              const [next, ...rest] = lane?.waiting ?? []
              if (lane === undefined || next === undefined) {
                lanes.delete(key)
                return
              }
              lanes.set(key, { waiting: rest, running: next })
              // A failed job must not take the lane's later messages with it. Only the cause's tag
              // is logged: a cause can quote a message.
              yield* Effect.raceFirst(next.run, Deferred.await(next.cancelled)).pipe(
                Effect.catchCause((cause) =>
                  Cause.hasInterruptsOnly(cause)
                    ? Effect.failCause(cause)
                    : Effect.logError("A chat job died").pipe(
                        Effect.annotateLogs({ reasons: cause.reasons.map((reason) => reason._tag).join(",") })
                      )
                )
              )
            }
          })

        const submit = (key: string, owner: number, run: Effect.Effect<void>) =>
          Effect.gen(function* () {
            const cancelled = yield* Deferred.make<true>()
            const job: Job = { owner, run, cancelled }
            const lane = lanes.get(key)
            if (lane !== undefined) {
              if (lane.waiting.length >= limits.maxQueued) {
                return false
              }
              lanes.set(key, { ...lane, waiting: [...lane.waiting, job] })
              return true
            }
            if (lanes.size >= limits.maxLanes) {
              return false
            }
            lanes.set(key, { waiting: [job], running: undefined })
            yield* FiberMap.run(fibers, key, drain(key))
            return true
          })

        const cancel = (key: string, owner: number) =>
          Effect.suspend(() => {
            const lane = lanes.get(key)
            if (lane === undefined) {
              return Effect.void
            }
            lanes.set(key, { ...lane, waiting: lane.waiting.filter((job) => job.owner !== owner) })
            return lane.running?.owner === owner
              ? Effect.asVoid(Deferred.succeed(lane.running.cancelled, true))
              : Effect.void
          })

        return Lanes.of({ submit, cancel })
      })
    )

  static readonly layer = Lanes.layerWith(defaultLaneLimits)
}
