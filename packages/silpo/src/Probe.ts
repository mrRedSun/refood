import type { ServiceCause } from "@refood/domain"
import { Effect, Option } from "effect"
import type { HttpClient } from "effect/http"
import { silpoCause } from "./Errors.ts"
import { discoverAuthorizationServer } from "./OAuth.ts"

/** Why Silpo's public OAuth discovery for `mcpUrl` failed, and none when it answered. No Member's token is used. */
export const probeSilpo = (http: HttpClient.HttpClient, mcpUrl: string): Effect.Effect<Option.Option<ServiceCause>> =>
  discoverAuthorizationServer(http, mcpUrl).pipe(
    Effect.as(Option.none<ServiceCause>()),
    Effect.catch((error) => Effect.succeed(Option.some(silpoCause(error))))
  )
