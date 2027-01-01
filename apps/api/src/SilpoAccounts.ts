import { SilpoAuthAttemptRepository } from "@refood/db"
import {
  type SilpoConnection,
  SilpoConnectionStore,
  outageAnnotations,
  ServiceCause,
  SilpoNotConfigured,
  SilpoOAuthUnavailable,
  SilpoOwnNotConnected,
  type SilpoReturn,
  SilpoSharedConflict,
  type SilpoStatusView,
  type SilpoStoreUnavailable
} from "@refood/domain"
import {
  clientMetadata,
  type SilpoActor,
  type SilpoAuthorizationCallback,
  SilpoClient,
  SilpoSettings,
  SilpoSettingsInvalid,
  silpoCause,
  type SilpoUnavailable
} from "@refood/silpo"
import { Context, DateTime, Duration, Effect, Layer, Option, Schema } from "effect"
import { returnPath } from "./oidc/Flow.ts"
import { ApiSettings } from "./Settings.ts"
import { hashToken } from "./Tokens.ts"

/** Where Silpo sends the browser back to. `SILPO_REDIRECT_URI` names it on the app's own origin. */
export const silpoCallbackPath = "/silpo/callback"

/** Where a Member lands when the page they came from is not known. */
const profilePath = "/profile"

/** How long a Member has between leaving for Silpo and coming back. */
const attemptLifetime = Duration.minutes(10)

/** Where to go after the callback: `returnTo`, with how it ended for the web app to show. */
export const returnLocation = (returnTo: string, outcome: SilpoReturn, why?: ServiceCause): string => {
  const url = new URL(returnTo, "http://refood.invalid")
  url.searchParams.set("silpo", outcome)
  url.searchParams.delete("silpoCause")
  if (why !== undefined) url.searchParams.set("silpoCause", why._tag)
  // Checked again as written: resolving `/..//host` leaves `//host`, which names another origin.
  return returnPath(Option.some(`${url.pathname}${url.search}${url.hash}`), `${profilePath}?silpo=${outcome}`)
}

/** The Client ID Metadata Document this app serves, and where. */
export interface ClientDocument {
  readonly path: `/${string}`
  readonly body: Readonly<Record<string, Schema.Json>>
}

/** A signed-in browser as the callback finds it. */
export interface CallbackSession {
  readonly token: string
  readonly actor: SilpoActor
}

/**
 * A Member's Silpo connection as the app manages it: status, connecting through OAuth, sharing
 * and disconnecting. Tokens and the `state` never leave this service.
 */
export class SilpoAccounts extends Context.Service<
  SilpoAccounts,
  {
    readonly status: (actor: SilpoActor) => Effect.Effect<SilpoStatusView, SilpoOAuthUnavailable>
    /** Starts connecting the Member's account in this session: the address to send them to. */
    readonly connect: (
      actor: SilpoActor,
      sessionToken: string,
      returnTo: Option.Option<string>
    ) => Effect.Effect<string, SilpoNotConfigured | SilpoOAuthUnavailable>
    /** Finishes it, at most once and only in the session that started it: where to send the browser. */
    readonly finish: (
      session: Option.Option<CallbackSession>,
      callback: SilpoAuthorizationCallback
    ) => Effect.Effect<string>
    readonly setShared: (
      actor: SilpoActor,
      shared: boolean
    ) => Effect.Effect<void, SilpoNotConfigured | SilpoOwnNotConnected | SilpoSharedConflict | SilpoOAuthUnavailable>
    /** Removes the Member's connection. Having none is fine. */
    readonly disconnect: (actor: SilpoActor) => Effect.Effect<void, SilpoOAuthUnavailable>
    /** Set when `SILPO_CLIENT_METADATA_URL` is on this app's origin, so this app has to serve it. */
    readonly clientDocument: Option.Option<ClientDocument>
  }
>()("@refood/api/SilpoAccounts") {
  /** Without `SILPO_TOKEN_KEYS`: there is nothing to connect, and the app says so. */
  static readonly disabled = Layer.succeed(SilpoAccounts, {
    status: () => Effect.succeed({ configured: false, own: Option.none(), householdShared: Option.none() }),
    connect: () => Effect.fail(new SilpoNotConfigured()),
    finish: () => Effect.succeed(returnLocation(profilePath, "failed")),
    setShared: () => Effect.fail(new SilpoNotConfigured()),
    disconnect: () => Effect.void,
    clientDocument: Option.none()
  })

  /** Needs the Silpo client with its settings and store, the attempts, and the api's settings. */
  static readonly layer = Layer.effect(
    SilpoAccounts,
    Effect.gen(function* () {
      const { origin } = yield* ApiSettings
      const settings = yield* SilpoSettings
      const client = yield* SilpoClient
      const connections = yield* SilpoConnectionStore
      const attempts = yield* SilpoAuthAttemptRepository

      if (settings.redirectUri !== `${origin}${silpoCallbackPath}`) {
        yield* Effect.fail(
          new SilpoSettingsInvalid({
            message: `SILPO_REDIRECT_URI must be PUBLIC_URL followed by ${silpoCallbackPath}`
          })
        )
      }
      const clientDocument = yield* ownDocument(origin, settings.clientMetadataUrl, settings.redirectUri)

      const unavailable = (error: SilpoUnavailable | SilpoStoreUnavailable) =>
        new SilpoOAuthUnavailable({
          failure: error._tag === "SilpoUnavailable" ? silpoCause(error) : ServiceCause.cases.Internal.make({})
        })
      const inHousehold = (actor: SilpoActor, connection: SilpoConnection) =>
        connection.householdId === actor.householdId

      const status = Effect.fn("SilpoAccounts.status")(function* (actor: SilpoActor) {
        const [own, shared] = yield* Effect.all([
          connections.forMember(actor.memberId),
          connections.sharedFor(actor.householdId)
        ]).pipe(
          // The client logs its own failures; the store is read here directly.
          Effect.tapError(() =>
            Effect.logWarning("An outside request failed").pipe(
              Effect.annotateLogs({
                ...outageAnnotations("silpo", ServiceCause.cases.Internal.make({})),
                operation: "status"
              })
            )
          ),
          Effect.mapError(unavailable)
        )
        const visible = (found: typeof own) =>
          found.pipe(
            Option.map((stored) => stored.connection),
            Option.filter((connection) => inHousehold(actor, connection))
          )
        return { configured: true, own: visible(own), householdShared: visible(shared) }
      })

      const connect = Effect.fn("SilpoAccounts.connect")(function* (
        actor: SilpoActor,
        sessionToken: string,
        returnTo: Option.Option<string>
      ) {
        const { authorizationUrl, pending } = yield* client.startAuthorization(actor).pipe(Effect.mapError(unavailable))
        yield* attempts.save({
          stateHash: hashToken(pending.state),
          sessionHash: hashToken(sessionToken),
          memberId: pending.memberId,
          householdId: pending.householdId,
          issuer: pending.issuer,
          clientId: pending.clientId,
          codeVerifier: pending.codeVerifier,
          returnTo: returnPath(returnTo, profilePath),
          expiresAt: DateTime.addDuration(yield* DateTime.now, attemptLifetime)
        })
        return authorizationUrl
      })

      /** Completes the attempt this session started with this `state`, if there is one. */
      const complete = Effect.fnUntraced(function* (session: CallbackSession, callback: SilpoAuthorizationCallback) {
        const state = callback.state ?? ""
        const found = yield* attempts.take(hashToken(state), hashToken(session.token), yield* DateTime.now)
        if (Option.isNone(found)) {
          return { returnTo: profilePath, outcome: "expired" as const }
        }
        const attempt = found.value
        // Its hash was found, so the state is the one this attempt started with.
        const outcome = yield* client.completeAuthorization(session.actor, { ...attempt, state }, callback).pipe(
          Effect.as("connected" as const),
          Effect.catchTags({
            SilpoAuthorizationRejected: ({ reason }) =>
              reason === "Denied"
                ? Effect.succeed("declined" as const)
                : Effect.as(
                    Effect.logWarning("Silpo connection refused").pipe(Effect.annotateLogs({ reason })),
                    "failed" as const
                  ),
            SilpoCartAlreadyShared: () => Effect.succeed("failed" as const),
            SilpoUnavailable: (error) => Effect.succeed(silpoCause(error))
          })
        )
        return typeof outcome === "string"
          ? { returnTo: attempt.returnTo, outcome }
          : { returnTo: attempt.returnTo, outcome: "failed" as const, why: outcome }
      })

      const finish = Effect.fn("SilpoAccounts.finish")(
        (session: Option.Option<CallbackSession>, callback: SilpoAuthorizationCallback) =>
          Option.match(session, {
            onNone: () => Effect.succeed(returnLocation(profilePath, "expired")),
            onSome: (current) =>
              Effect.map(complete(current, callback), (ended) =>
                returnLocation(ended.returnTo, ended.outcome, "why" in ended ? ended.why : undefined)
              )
          })
      )

      return SilpoAccounts.of({
        status,
        connect,
        finish,
        setShared: (actor, shared) =>
          client.setShared(actor, shared).pipe(
            Effect.catchTags({
              SilpoNotConnected: () => Effect.fail(new SilpoOwnNotConnected()),
              SilpoCartAlreadyShared: () => Effect.fail(new SilpoSharedConflict()),
              SilpoUnavailable: (error) => Effect.fail(unavailable(error))
            })
          ),
        disconnect: (actor) => client.disconnect(actor).pipe(Effect.mapError(unavailable)),
        clientDocument
      })
    })
  )
}

const documentPath = /^\/oauth\/[\w-]+\.json$/u

/** The document to serve when the configured URL is on this app's origin; elsewhere someone else serves it. */
function ownDocument(origin: string, configured: Option.Option<string>, redirectUri: string) {
  return Effect.gen(function* () {
    const url = Option.filter(
      Option.map(configured, (href) => new URL(href)),
      (parsed) => parsed.origin === origin
    )
    if (Option.isNone(url)) {
      return Option.none<ClientDocument>()
    }
    if (!documentPath.test(url.value.pathname) || url.value.search !== "") {
      yield* Effect.fail(
        new SilpoSettingsInvalid({
          message: "SILPO_CLIENT_METADATA_URL on PUBLIC_URL must look like /oauth/<name>.json"
        })
      )
    }
    return Option.some<ClientDocument>({
      path: `/${url.value.pathname.slice(1)}`,
      body: { client_id: url.value.href, client_uri: origin, ...clientMetadata(redirectUri) }
    })
  })
}
