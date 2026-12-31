import {
  type SilpoConnectionId,
  SilpoConnectionStore,
  type SilpoRefreshBusy,
  SilpoRefreshLock,
  type SilpoStoreUnavailable
} from "@refood/domain"
import { Context, Data, DateTime, Duration, Effect, Layer, Option, Ref, type Redacted } from "effect"
import { type HttpClient } from "effect/http"
import { type AuthorizationServer, refreshTokens, type SilpoAuthUnavailable } from "./OAuth.ts"
import { type SilpoTokens, TokenCipher } from "./TokenCipher.ts"

/** The connection is gone, or Silpo no longer accepts it: the Member has to connect again. */
export class SilpoReauthorizationRequired extends Data.TaggedError("SilpoReauthorizationRequired")<{
  readonly connectionId: SilpoConnectionId
}> {}

/** Where refood talks to Silpo, found once with `discover` and fixed for the process. */
export interface SilpoClientSettings {
  readonly server: AuthorizationServer
  readonly clientId: string
  readonly resource: string
}

/** A token this close to its expiry is refreshed before it is used. */
export const refreshMargin = Duration.minutes(1)

const isFresh = (tokens: SilpoTokens, now: DateTime.Utc): boolean =>
  DateTime.isGreaterThan(tokens.expiresAt, DateTime.addDuration(now, refreshMargin))

/**
 * Hands out a usable access token for a SilpoConnection, refreshing it under the connection's
 * `SilpoRefreshLock` when it is about to expire. Inside the lock the stored tokens are read again,
 * so a refresh another process finished while this one waited is used rather than repeated: a
 * refresh token is spent at most once.
 *
 * A rejected grant, an interrupted earlier refresh or tokens that no longer decrypt mark the
 * connection `ReauthorizationRequired`. A busy lock or an unreachable Silpo is reported as it is,
 * and the connection keeps its status, since trying again later may work.
 */
export class SilpoAccessTokens extends Context.Service<
  SilpoAccessTokens,
  {
    readonly forConnection: (
      id: SilpoConnectionId
    ) => Effect.Effect<
      Redacted.Redacted,
      SilpoReauthorizationRequired | SilpoRefreshBusy | SilpoAuthUnavailable | SilpoStoreUnavailable
    >
  }
>()("@refood/silpo/SilpoAccessTokens") {
  static readonly layer = (settings: SilpoClientSettings) =>
    Layer.effect(
      SilpoAccessTokens,
      Effect.gen(function* () {
        const store = yield* SilpoConnectionStore
        const lock = yield* SilpoRefreshLock
        const cipher = yield* TokenCipher
        const context = yield* Effect.context<HttpClient.HttpClient>()

        const readTokens = (id: SilpoConnectionId) =>
          Effect.gen(function* () {
            const stored = yield* store
              .get(id)
              .pipe(Effect.flatMap(Effect.fromOption(() => new SilpoReauthorizationRequired({ connectionId: id }))))
            if (stored.connection.status === "ReauthorizationRequired") {
              yield* Effect.fail(new SilpoReauthorizationRequired({ connectionId: id }))
            }
            const binding = { connectionId: id, householdId: stored.connection.householdId }
            const tokens = yield* cipher.decrypt(stored.tokens, binding)
            return { stored, binding, tokens }
          })

        const markReauthorization = (id: SilpoConnectionId) =>
          store
            .setStatus(id, "ReauthorizationRequired")
            .pipe(Effect.andThen(Effect.fail(new SilpoReauthorizationRequired({ connectionId: id }))))

        const forConnection = Effect.fn("SilpoAccessTokens.forConnection")(
          function* (id: SilpoConnectionId) {
            const first = yield* readTokens(id)
            if (isFresh(first.tokens, yield* DateTime.now)) {
              return first.tokens.accessToken
            }
            const issued = yield* Ref.make(Option.none<Redacted.Redacted>())
            yield* lock.run(
              id,
              Effect.gen(function* () {
                const current = yield* readTokens(id)
                if (isFresh(current.tokens, yield* DateTime.now)) {
                  yield* Ref.set(issued, Option.some(current.tokens.accessToken))
                  return current.stored.tokens
                }
                const next = yield* refreshTokens({
                  server: settings.server,
                  clientId: settings.clientId,
                  resource: settings.resource,
                  refreshToken: current.tokens.refreshToken
                }).pipe(Effect.provideContext(context))
                yield* Ref.set(issued, Option.some(next.accessToken))
                return yield* cipher.encrypt(next, current.binding)
              })
            )
            return yield* Ref.get(issued).pipe(
              Effect.flatMap(Effect.fromOption(() => new SilpoReauthorizationRequired({ connectionId: id })))
            )
          },
          (effect, id) =>
            effect.pipe(
              Effect.catchTags({
                SilpoGrantRejected: () => markReauthorization(id),
                SilpoRefreshInterrupted: () => markReauthorization(id),
                SilpoTokensUnreadable: () => markReauthorization(id)
              })
            )
        )

        return SilpoAccessTokens.of({ forConnection })
      })
    )
}
