import { Context, DateTime, Duration, Effect, Layer, Ref } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"

export interface PollState {
  /** The last long poll that answered, or the start of the process. */
  readonly lastSuccess: DateTime.Utc
  readonly failuresInARow: number
}

/** A healthy poll answers at least once a minute, so this is several missed ones. */
export const maxSilence = Duration.seconds(180)
export const maxFailuresInARow = 5

export const isHealthy = (state: PollState, now: DateTime.Utc): boolean =>
  state.failuresInARow < maxFailuresInARow &&
  DateTime.isLessThan(now, DateTime.addDuration(state.lastSuccess, maxSilence))

export class PollHealth extends Context.Service<
  PollHealth,
  {
    readonly succeeded: Effect.Effect<void>
    readonly failed: Effect.Effect<void>
    readonly healthy: Effect.Effect<boolean>
  }
>()("@refood/bot/PollHealth") {
  static readonly layer = Layer.effect(
    PollHealth,
    Effect.gen(function* () {
      const state = yield* Ref.make<PollState>({ lastSuccess: yield* DateTime.now, failuresInARow: 0 })
      return PollHealth.of({
        succeeded: Effect.flatMap(DateTime.now, (lastSuccess) => Ref.set(state, { lastSuccess, failuresInARow: 0 })),
        failed: Ref.update(state, (current) => ({ ...current, failuresInARow: current.failuresInARow + 1 })),
        healthy: Effect.zipWith(Ref.get(state), DateTime.now, isHealthy)
      })
    })
  )
}

/** `GET /healthz`: 200 while long polling works, 503 once it has failed for a while. */
export const HealthRoutes = HttpRouter.add(
  "GET",
  "/healthz",
  Effect.flatMap(Effect.service(PollHealth), (health) =>
    Effect.map(health.healthy, (healthy) =>
      HttpServerResponse.text(healthy ? "ok" : "polling is failing", { status: healthy ? 200 : 503 })
    )
  )
)
