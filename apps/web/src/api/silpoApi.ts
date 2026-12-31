import type {
  HouseholdRequired,
  SignInRequired,
  SilpoGroup,
  SilpoNotConfigured,
  SilpoOAuthUnavailable,
  SilpoOwnNotConnected,
  SilpoSharedConflict,
  SilpoStatusView
} from "@refood/domain"
import { Effect } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { ApiUnavailable, silpoTimeout, transportFailures } from "./errors.ts"

type Common = SignInRequired | HouseholdRequired | ApiUnavailable

/** The Member's Silpo connection. */
export interface SilpoApiShape {
  readonly silpoStatus: Effect.Effect<SilpoStatusView, Common | SilpoOAuthUnavailable>
  /** The address at Silpo to send the browser to. It comes back to `returnTo` with how it ended. */
  readonly silpoConnect: (returnTo: string) => Effect.Effect<URL, Common | SilpoNotConfigured | SilpoOAuthUnavailable>
  readonly silpoShare: (
    shared: boolean
  ) => Effect.Effect<
    SilpoStatusView,
    Common | SilpoNotConfigured | SilpoOwnNotConnected | SilpoSharedConflict | SilpoOAuthUnavailable
  >
  readonly silpoDisconnect: Effect.Effect<void, Common | SilpoOAuthUnavailable>
}

/** The address comes from outside, so only a web address is ever followed. */
const webAddress = (text: string): Effect.Effect<URL, ApiUnavailable> => {
  const url = URL.parse(text)
  return url !== null && (url.protocol === "https:" || url.protocol === "http:")
    ? Effect.succeed(url)
    : Effect.fail(new ApiUnavailable({ cause: "authorization address" }))
}

/** `SilpoApiShape` over the derived `RefoodApi` client. */
export const silpoApi = (client: HttpApiClient.Client<typeof SilpoGroup>): SilpoApiShape => ({
  silpoStatus: client.silpo.status().pipe(Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures)),
  silpoConnect: (returnTo) =>
    client.silpo.connect({ payload: { returnTo } }).pipe(
      Effect.timeout(silpoTimeout),
      Effect.catchTags(transportFailures),
      Effect.flatMap((view) => webAddress(view.authorizationUrl))
    ),
  silpoShare: (shared) =>
    client.silpo
      .setShared({ payload: { shared } })
      .pipe(Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures)),
  silpoDisconnect: client.silpo
    .disconnect()
    .pipe(Effect.asVoid, Effect.timeout(silpoTimeout), Effect.catchTags(transportFailures))
})
