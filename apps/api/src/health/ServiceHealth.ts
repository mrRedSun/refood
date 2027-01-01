import type { ServiceName } from "@refood/domain"
import { Clock, Effect, Layer, Option, Ref } from "effect"
import { HttpRouter, HttpServerResponse } from "effect/http"
import { Faults } from "./Faults.ts"
import { type Probe, Probes } from "./Probes.ts"
import { afterProbe, probeEvery, type ServiceState, stateOf, unprobed } from "./Verdict.ts"

/** Services with no probe, which only real use judges. */
const unprobedServices: readonly ServiceName[] = ["photos"]

/** A probe that asks at most once in `probeEvery`, however often it is read, and remembers refusals. */
const paced = (probe: Probe) =>
  Effect.gen(function* () {
    const probed = yield* Ref.make(unprobed)
    const read = yield* Effect.cachedWithTTL(
      probe.ask.pipe(
        Effect.flatMap((failure) =>
          Ref.updateAndGet(probed, (before) => afterProbe(before, Option.getOrUndefined(failure)))
        )
      ),
      probeEvery
    )
    return { service: probe.service, read }
  })

/**
 * `GET /health/services`, for Uptime Kuma, with no sign-in: the state of each outside service by
 * name and nothing else. 503 when a failure on refood's side is confirmed; an outage of theirs
 * stays 200.
 */
export const ServiceHealthRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const faults = yield* Faults
    const probes = yield* Effect.forEach(yield* Probes, paced)
    const answer = Effect.gen(function* () {
      const found = yield* Effect.forEach(
        probes,
        ({ read, service }) => Effect.map(read, (probed) => [service, probed] as const),
        { concurrency: "unbounded" }
      )
      const now = yield* Clock.currentTimeMillis
      const states: readonly (readonly [ServiceName, ServiceState])[] = [
        ...found.map(([service, probed]) => [service, stateOf(probed, faults.recent(service, now))] as const),
        ...unprobedServices.map((service) => [service, stateOf(unprobed, faults.recent(service, now))] as const)
      ]
      const fault = states.some(([, state]) => state === "fault")
      return HttpServerResponse.jsonUnsafe(
        { status: fault ? "fault" : "ok", services: Object.fromEntries(states) },
        { status: fault ? 503 : 200, headers: { "cache-control": "no-store" } }
      )
    })
    return HttpRouter.add("GET", "/health/services", answer)
  })
)
