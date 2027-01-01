import type { SignInRequired, WhatsNewChange, WhatsNewGroup, WhatsNewSettings } from "@refood/domain"
import { Effect } from "effect"
import type { HttpClient } from "effect/http"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, requestFailures, transportFailures, unavailable, type ApiUnavailable } from "./errors.ts"

type Common = SignInRequired | ApiUnavailable

/** What changed: the Member's own mark and switch, and whether a newer build is live. */
export interface WhatsNewApiShape {
  readonly whatsNew: Effect.Effect<WhatsNewSettings, Common>
  readonly changeWhatsNew: (change: WhatsNewChange) => Effect.Effect<void, Common>
  /** The page the server serves now, asked of the server and not the browser's cache. */
  readonly appPage: Effect.Effect<string, ApiUnavailable>
}

/** `WhatsNewApiShape` over the derived `RefoodApi` client, and `http` for the page itself. */
export const whatsNewApi = (
  client: HttpApiClient.Client<typeof WhatsNewGroup>,
  http: HttpClient.HttpClient
): WhatsNewApiShape => ({
  whatsNew: client.whatsNew.get().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  changeWhatsNew: (change) =>
    client.whatsNew
      .change({ payload: change })
      .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  appPage: http.get("/", { headers: { "cache-control": "no-cache" } }).pipe(
    Effect.flatMap((response) => response.text),
    Effect.timeout(callTimeout),
    Effect.catchTags({ HttpClientError: requestFailures.HttpClientError, TimeoutError: unavailable })
  )
})
