import { randomUUID, timingSafeEqual } from "node:crypto"
import {
  type CartDiff,
  type SilpoCartAlreadyShared,
  HouseholdId,
  MemberId,
  outageAnnotations,
  ServiceCause,
  SilpoClientStore,
  SilpoConnection,
  SilpoConnectionId,
  SilpoConnectionStore,
  type SilpoProductId,
  SilpoRefreshLock,
  SilpoStoreUnavailable,
  type StoredSilpoConnection
} from "@refood/domain"
import { Clock, Context, Effect, Layer, Option, Redacted, Ref, Schema, type Scope } from "effect"
import { HttpClient } from "effect/http"
import { verifyTools } from "./Allowlist.ts"
import {
  applyCartChanges,
  type CartChangeResult,
  type CartUndoResult,
  type QuantityMode,
  undoCartChanges
} from "./CartSync.ts"
import {
  SilpoAuthorizationRejected,
  type SilpoInvalidInput,
  type SilpoNoActiveCart,
  SilpoNotConnected,
  SilpoReauthorizationRequired,
  SilpoToolChanged,
  SilpoUnavailable,
  silpoCause
} from "./Errors.ts"
import { type McpUnauthorized, openMcpSession } from "./Mcp.ts"
import {
  type AuthorizationServerMetadata,
  authorizationUrl,
  discoverAuthorizationServer,
  type IssuedTokens,
  makePkce,
  makeState,
  registerClient,
  requestTokens,
  revokeToken,
  TokenRequestFailed
} from "./OAuth.ts"
import { required } from "./Require.ts"
import { SilpoSettings } from "./Settings.ts"
import { decryptTokens, encryptTokens, type SilpoTokens, type TokenBinding } from "./Tokens.ts"
import {
  type CartProductMeta,
  makeTools,
  type SilpoProduct,
  type SilpoProductDetails,
  type SilpoSearch,
  type SilpoTools,
  cartEntries,
  type SilpoCartEntry
} from "./Tools.ts"

/** The signed-in Member acting, with the Household they act in. */
export interface SilpoActor {
  readonly memberId: MemberId
  readonly householdId: HouseholdId
}

/**
 * An authorization in progress. The app keeps it in the Member's server-side session, never in
 * the browser, and hands it back with the callback, which binds the callback to that session.
 */
export const PendingSilpoAuthorization = Schema.Struct({
  memberId: MemberId,
  householdId: HouseholdId,
  issuer: Schema.NonEmptyString,
  clientId: Schema.NonEmptyString,
  state: Schema.NonEmptyString,
  codeVerifier: Schema.NonEmptyString
})
export type PendingSilpoAuthorization = typeof PendingSilpoAuthorization.Type

/** The query of the redirect back from Silpo's authorization page. */
export const SilpoAuthorizationCallback = Schema.Struct({
  code: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(Schema.String),
  iss: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String)
})
export type SilpoAuthorizationCallback = typeof SilpoAuthorizationCallback.Type

/** Failures of a session's methods. */
export type SilpoSessionError = SilpoUnavailable | SilpoToolChanged | SilpoInvalidInput | SilpoNoActiveCart

/** What one MCP session against one SilpoConnection's cart can do; nothing else is reachable. */
export interface SilpoSession {
  readonly connectionId: SilpoConnectionId
  readonly searchProducts: (
    query: string,
    limit: number
  ) => Effect.Effect<SilpoSearch<readonly SilpoProduct[]>, SilpoSessionError>
  readonly searchProductsBatch: (
    queries: readonly string[],
    limit: number
  ) => Effect.Effect<SilpoSearch<readonly (readonly SilpoProduct[])[]>, SilpoSessionError>
  readonly productDetails: (slug: string) => Effect.Effect<SilpoProductDetails, SilpoSessionError>
  readonly readCart: Effect.Effect<ReadonlyMap<SilpoProductId, number>, SilpoSessionError>
  readonly readCartLines: Effect.Effect<readonly SilpoCartEntry[], SilpoSessionError>
  /**
   * Brings each product to its quantity, read by `mode` (`exact` unless given), and returns what
   * changed, for the checkpoint.
   * Once writing has started it finishes even if the caller is cancelled. A cancelled caller never
   * receives the result, so run this and the checkpoint write together in `Effect.uninterruptible`.
   */
  readonly applyCartChanges: (
    wanted: ReadonlyMap<SilpoProductId, number>,
    meta?: ReadonlyMap<SilpoProductId, CartProductMeta>,
    mode?: QuantityMode
  ) => Effect.Effect<CartChangeResult, SilpoSessionError>
  /**
   * Reverses a recorded diff against the cart as it is now, reporting what it could not restore.
   * Interruption works as for `applyCartChanges`.
   */
  readonly undoCartChanges: (recorded: CartDiff) => Effect.Effect<CartUndoResult, SilpoSessionError>
}

export type SilpoAccessError = SilpoNotConnected | SilpoUnavailable | SilpoReauthorizationRequired

export interface SilpoClientShape {
  /** Starts connecting the actor's own Silpo account: the URL to send them to, and what to keep. */
  readonly startAuthorization: (
    actor: SilpoActor
  ) => Effect.Effect<
    { readonly authorizationUrl: string; readonly pending: PendingSilpoAuthorization },
    SilpoUnavailable
  >
  /**
   * Finishes it, creating the actor's SilpoConnection. It replaces their earlier one and revokes
   * its tokens. The new connection is never shared, so a Member who had shared their cart has to
   * share it again, and apps/api has to tell them. `SilpoCartAlreadyShared` is the store's typed
   * refusal of `create`, which an unshared connection does not meet.
   */
  readonly completeAuthorization: (
    actor: SilpoActor,
    pending: PendingSilpoAuthorization,
    callback: SilpoAuthorizationCallback
  ) => Effect.Effect<SilpoConnection, SilpoAuthorizationRejected | SilpoCartAlreadyShared | SilpoUnavailable>
  /**
   * The SilpoConnection whose cart the actor may use: `connectionId` when given (as undo does, to
   * reach the cart a checkpoint changed), otherwise their own, otherwise the one shared with their
   * Household.
   */
  readonly cartConnection: (
    actor: SilpoActor,
    connectionId?: SilpoConnectionId
  ) => Effect.Effect<SilpoConnection, SilpoNotConnected | SilpoUnavailable>
  /** Runs `use` with an MCP session whose tools were checked against their pins. */
  readonly withSession: <A, E, R>(
    actor: SilpoActor,
    use: (session: SilpoSession) => Effect.Effect<A, E, R>,
    connectionId?: SilpoConnectionId
  ) => Effect.Effect<A, E | SilpoAccessError, Exclude<R, Scope.Scope>>
  /**
   * The owner grants or withdraws the Household's access to their cart. A Household has at most
   * one shared cart, so granting it while another Member shares theirs is `SilpoCartAlreadyShared`,
   * for apps/api to offer to replace that one.
   */
  readonly setShared: (
    actor: SilpoActor,
    shared: boolean
  ) => Effect.Effect<void, SilpoNotConnected | SilpoCartAlreadyShared | SilpoUnavailable>
  /** Removes the actor's own connection, revoking its tokens at Silpo where it can. */
  readonly disconnect: (actor: SilpoActor) => Effect.Effect<void, SilpoUnavailable>
  /** Re-encrypts a connection's tokens with the current key; true when it rewrote them. */
  readonly reencryptTokens: (id: SilpoConnectionId) => Effect.Effect<boolean, SilpoUnavailable>
}

/** A token this close to expiry is refreshed before use. */
const expirySkewMillis = 60_000
/** Used when a token response gives no lifetime. */
const defaultLifetimeSeconds = 3_600
const metadataTtlMillis = 60 * 60_000

const storeError = new SilpoUnavailable({ reason: "Store" })

/** A store's typed refusal, as opposed to its I/O failure. */
const isRefusal = <E>(error: E): error is Exclude<E, SilpoStoreUnavailable> => !(error instanceof SilpoStoreUnavailable)

/**
 * The one log line of a failed Silpo operation, with whose side it is on. Every public method
 * passes through it, so the web app, the bot and the chef's tools need not log it again.
 */
const logged =
  (operation: string) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.tapError(effect, (error) => {
      if (error instanceof SilpoUnavailable) {
        return Effect.logWarning("An outside request failed").pipe(
          Effect.annotateLogs({
            ...outageAnnotations("silpo", silpoCause(error), error.status),
            operation,
            reason: error.reason
          })
        )
      }
      return error instanceof SilpoToolChanged
        ? Effect.logWarning("An outside request failed").pipe(
            Effect.annotateLogs({
              ...outageAnnotations("silpo", ServiceCause.cases.Refused.make({})),
              operation,
              reason: "ToolChanged",
              tool: error.tool
            })
          )
        : Effect.void
    })

const bindingOf = (connection: SilpoConnection): TokenBinding => ({
  connectionId: connection.id,
  householdId: connection.householdId
})

const sameSecret = (left: string, right: string): boolean => {
  const a = Buffer.from(left, "utf8")
  const b = Buffer.from(right, "utf8")
  return a.length === b.length && timingSafeEqual(a, b)
}

export class SilpoClient extends Context.Service<SilpoClient, SilpoClientShape>()("@refood/silpo/SilpoClient") {
  /** Needs `HttpClient`, `SilpoSettings` and the three Silpo ports from packages/domain. */
  static readonly layer = Layer.effect(
    SilpoClient,
    Effect.gen(function* () {
      const http = yield* HttpClient.HttpClient
      const settings = yield* SilpoSettings
      const connections = yield* SilpoConnectionStore
      const clients = yield* SilpoClientStore
      const refreshLock = yield* SilpoRefreshLock
      const metadataCache = yield* Ref.make(
        Option.none<{ readonly metadata: AuthorizationServerMetadata; readonly at: number }>()
      )

      /** A store's I/O failure becomes `SilpoUnavailable`; its typed refusals pass through. */
      const store = <A, E>(
        effect: Effect.Effect<A, E>
      ): Effect.Effect<A, Exclude<E, SilpoStoreUnavailable> | SilpoUnavailable> =>
        Effect.mapError(effect, (error) => (isRefusal(error) ? error : storeError))

      const metadata = Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis
        const cached = yield* Ref.get(metadataCache)
        if (Option.isSome(cached) && now - cached.value.at < metadataTtlMillis) {
          return cached.value.metadata
        }
        const fresh = yield* discoverAuthorizationServer(http, settings.mcpUrl)
        yield* Ref.set(metadataCache, Option.some({ metadata: fresh, at: now }))
        return fresh
      })

      /** One client per issuer: CIMD where Silpo supports it, otherwise one stored registration. */
      const clientIdFor = (server: AuthorizationServerMetadata) =>
        Effect.gen(function* () {
          if (server.client_id_metadata_document_supported === true && Option.isSome(settings.clientMetadataUrl)) {
            return settings.clientMetadataUrl.value
          }
          const stored = yield* store(clients.get(server.issuer))
          if (Option.isSome(stored)) {
            return stored.value.clientId
          }
          const clientId = yield* registerClient(http, server, settings.redirectUri)
          const kept = yield* store(clients.saveIfAbsent({ issuer: server.issuer, clientId }))
          return kept.clientId
        })

      const toTokens = (
        server: AuthorizationServerMetadata,
        clientId: string,
        issued: IssuedTokens,
        previous: Option.Option<SilpoTokens>
      ) =>
        Effect.map(Clock.currentTimeMillis, (now): SilpoTokens => ({
          issuer: server.issuer,
          clientId,
          accessToken: issued.accessToken,
          // A refresh response may omit the refresh token, meaning the old one stays good.
          refreshToken: Option.orElse(issued.refreshToken, () =>
            Option.flatMap(previous, (tokens) => tokens.refreshToken)
          ),
          expiresAt: now + Option.getOrElse(issued.expiresIn, () => defaultLifetimeSeconds) * 1000,
          scope: Option.orElse(issued.scope, () => Option.flatMap(previous, (tokens) => tokens.scope))
        }))

      const readTokens = (stored: StoredSilpoConnection) =>
        decryptTokens(settings, stored.tokens, bindingOf(stored.connection)).pipe(
          // A row that does not decrypt was copied, tampered with or encrypted by a removed key.
          // It is not marked, since a misconfigured key would otherwise mark every connection.
          Effect.mapError(() => new SilpoReauthorizationRequired({ connectionId: stored.connection.id }))
        )

      /** Revokes a stored connection's tokens at Silpo, where they can be read and Silpo allows it. */
      const revoke = (stored: StoredSilpoConnection) =>
        Effect.gen(function* () {
          const tokens = yield* Effect.option(readTokens(stored))
          const server = yield* Effect.option(metadata)
          if (Option.isSome(tokens) && Option.isSome(server) && server.value.issuer === tokens.value.issuer) {
            const token = Option.getOrElse(tokens.value.refreshToken, () => tokens.value.accessToken)
            yield* revokeToken(http, server.value, tokens.value.clientId, token)
          }
        })

      const startAuthorization = Effect.fn("SilpoClient.startAuthorization")(function* (actor: SilpoActor) {
        const server = yield* metadata
        const clientId = yield* clientIdFor(server)
        const pkce = makePkce()
        const state = makeState()
        return {
          authorizationUrl: authorizationUrl(server, {
            clientId,
            redirectUri: settings.redirectUri,
            resource: settings.mcpUrl,
            challenge: pkce.challenge,
            state,
            scope: settings.scope
          }),
          pending: {
            memberId: actor.memberId,
            householdId: actor.householdId,
            issuer: server.issuer,
            clientId,
            state,
            codeVerifier: pkce.verifier
          }
        }
      })

      const completeAuthorization = Effect.fn("SilpoClient.completeAuthorization")(function* (
        actor: SilpoActor,
        pending: PendingSilpoAuthorization,
        callback: SilpoAuthorizationCallback
      ) {
        const reject = (reason: SilpoAuthorizationRejected["reason"]) =>
          Effect.fail(new SilpoAuthorizationRejected({ reason }))
        if (pending.memberId !== actor.memberId || pending.householdId !== actor.householdId) {
          yield* reject("MemberMismatch")
        }
        if (callback.state === undefined || !sameSecret(callback.state, pending.state)) {
          yield* reject("StateMismatch")
        }
        const server = yield* metadata
        // RFC 9207: the response must name the issuer the request went to. Where the server
        // promises `iss`, a response without it is refused too.
        const issuerOk =
          server.issuer === pending.issuer &&
          (callback.iss === undefined
            ? server.authorization_response_iss_parameter_supported !== true
            : callback.iss === pending.issuer)
        if (!issuerOk) yield* reject("IssuerMismatch")
        if (callback.error !== undefined) yield* reject("Denied")
        const code = yield* required(
          Option.filter(Option.fromUndefinedOr(callback.code), (value) => value.length > 0),
          new SilpoAuthorizationRejected({ reason: "MissingCode" })
        )
        const issued = yield* requestTokens(http, server, {
          grant_type: "authorization_code",
          code,
          redirect_uri: settings.redirectUri,
          client_id: pending.clientId,
          code_verifier: pending.codeVerifier,
          resource: settings.mcpUrl
        }).pipe(Effect.mapError((error) => error.failure))
        const tokens = yield* toTokens(server, pending.clientId, issued, Option.none())
        const connection: SilpoConnection = {
          id: SilpoConnectionId.make(randomUUID()),
          memberId: actor.memberId,
          householdId: actor.householdId,
          sharedWithHousehold: false,
          status: "Connected"
        }
        const replaced = yield* store(connections.forMember(actor.memberId))
        yield* store(connections.create({ connection, tokens: encryptTokens(settings, tokens, bindingOf(connection)) }))
        if (Option.isSome(replaced)) yield* revoke(replaced.value)
        yield* Effect.logInfo("silpo.connect").pipe(Effect.annotateLogs({ outcome: "connected" }))
        return connection
      })

      const usableConnection = (stored: Option.Option<StoredSilpoConnection>, actor: SilpoActor, shared: boolean) =>
        Option.filter(
          stored,
          ({ connection }) =>
            connection.householdId === actor.householdId &&
            (shared ? connection.sharedWithHousehold : connection.memberId === actor.memberId)
        )

      /** The stored connection the actor may use, checked again here whatever the store returned. */
      const resolve = (actor: SilpoActor, connectionId?: SilpoConnectionId) =>
        Effect.gen(function* () {
          const wanted = (stored: StoredSilpoConnection): boolean =>
            connectionId === undefined || stored.connection.id === connectionId
          const own = usableConnection(yield* store(connections.forMember(actor.memberId)), actor, false)
          if (Option.isSome(own) && wanted(own.value)) return own.value
          const shared = usableConnection(yield* store(connections.sharedFor(actor.householdId)), actor, true)
          return yield* required(Option.filter(shared, wanted), new SilpoNotConnected())
        })

      const markReauthorization = (id: SilpoConnectionId): Effect.Effect<never, SilpoReauthorizationRequired> =>
        connections
          .setStatus(id, "ReauthorizationRequired")
          .pipe(
            Effect.ignore,
            Effect.andThen(Effect.logWarning("silpo.refresh").pipe(Effect.annotateLogs({ outcome: "reauthorize" }))),
            Effect.andThen(Effect.fail(new SilpoReauthorizationRequired({ connectionId: id })))
          )

      const isFresh = (tokens: SilpoTokens, now: number): boolean => tokens.expiresAt - expirySkewMillis > now

      /**
       * The refresh lock, shielded from interruption. Silpo may use up the refresh token as soon
       * as it gets it, so a caller that goes away (a cancelled MCP request, say) must not stop the
       * new tokens from being stored: the lock would keep its mark and the Member would have to
       * connect again. The wait for the lock and each call inside it keep their own timeouts.
       */
      const locked: typeof refreshLock.run = (id, refreshing) => Effect.uninterruptible(refreshLock.run(id, refreshing))

      /**
       * Refreshes under the connection's lock, so one refresh token is sent once across processes.
       * Inside the lock it reads the row again: if another caller refreshed meanwhile, those tokens
       * are kept and Silpo is not called. The lock stores the new ciphertext before it releases,
       * and turns a refresh that died in between into `SilpoRefreshInterrupted`.
       */
      const refresh = (id: SilpoConnectionId, staleAccessToken: Redacted.Redacted) =>
        Effect.gen(function* () {
          let refreshed = Option.none<SilpoTokens>()
          yield* locked(
            id,
            Effect.gen(function* () {
              const current = yield* required(yield* store(connections.get(id)), new SilpoNotConnected())
              const { connection } = current
              if (connection.status !== "Connected") {
                yield* Effect.fail(new SilpoReauthorizationRequired({ connectionId: id }))
              }
              const tokens = yield* readTokens(current)
              const now = yield* Clock.currentTimeMillis
              if (
                !sameSecret(Redacted.value(tokens.accessToken), Redacted.value(staleAccessToken)) &&
                isFresh(tokens, now)
              ) {
                refreshed = Option.some(tokens)
                return current.tokens
              }
              const server = yield* metadata
              // Never send a refresh token to an issuer other than the one that issued it.
              const refreshToken = yield* required(
                Option.filter(tokens.refreshToken, () => server.issuer === tokens.issuer),
                new TokenRequestFailed({
                  kind: "InvalidGrant",
                  failure: new SilpoUnavailable({ reason: "TokenEndpoint" })
                })
              )
              const issued = yield* requestTokens(http, server, {
                grant_type: "refresh_token",
                refresh_token: Redacted.value(refreshToken),
                client_id: tokens.clientId,
                resource: settings.mcpUrl
              })
              const next = yield* toTokens(server, tokens.clientId, issued, Option.some(tokens))
              refreshed = Option.some(next)
              return encryptTokens(settings, next, bindingOf(connection))
            })
          )
          yield* Effect.logInfo("silpo.refresh").pipe(Effect.annotateLogs({ outcome: "refreshed" }))
          return yield* required(refreshed, storeError)
        }).pipe(
          Effect.catchTags({
            SilpoRefreshBusy: () => Effect.fail(new SilpoUnavailable({ reason: "RefreshBusy" })),
            SilpoRefreshInterrupted: () => markReauthorization(id),
            SilpoConnectionGone: () => Effect.fail(new SilpoNotConnected()),
            SilpoStoreUnavailable: () => Effect.fail(storeError),
            TokenRequestFailed: (error) => {
              switch (error.kind) {
                case "InvalidGrant":
                  return markReauthorization(id)
                case "Rejected":
                  return Effect.fail(error.failure)
                case "Ambiguous":
                  // The lock cleared its mark: the next try sends the old refresh token, which
                  // either still works or fails as invalid_grant if Silpo did rotate it.
                  return Effect.fail(error.failure)
              }
            }
          })
        )

      const accessTokenFor = (stored: StoredSilpoConnection) =>
        Effect.gen(function* () {
          const tokens = yield* readTokens(stored)
          const now = yield* Clock.currentTimeMillis
          return isFresh(tokens, now)
            ? tokens.accessToken
            : (yield* refresh(stored.connection.id, tokens.accessToken)).accessToken
        })

      const openSession = (stored: StoredSilpoConnection) =>
        Effect.gen(function* () {
          const id = stored.connection.id
          const token = yield* accessTokenFor(stored)
          const session = yield* openMcpSession(http, settings.mcpUrl, token).pipe(
            Effect.catchTag("McpUnauthorized", () =>
              refresh(id, token).pipe(
                Effect.flatMap((tokens) => openMcpSession(http, settings.mcpUrl, tokens.accessToken)),
                Effect.catchTag("McpUnauthorized", () => markReauthorization(id))
              )
            )
          )
          const listed = yield* session.listTools.pipe(
            Effect.catchTag("McpUnauthorized", () => markReauthorization(id))
          )
          const tools = makeTools(session, verifyTools(listed, settings.toolAllowlist), settings.toolAllowlist)
          yield* Effect.logDebug("silpo.session").pipe(Effect.annotateLogs({ usableTools: tools.usable.size }))
          return tools
        })

      /** Mid-session, a 401 is an unavailable call; the next session refreshes or asks to reconnect. */
      const sessionCall = <A>(effect: Effect.Effect<A, SilpoSessionError | McpUnauthorized>) =>
        Effect.catchTag(effect, "McpUnauthorized", () =>
          Effect.fail(new SilpoUnavailable({ reason: "SessionExpired" }))
        )

      const sessionOf = (connectionId: SilpoConnectionId, tools: SilpoTools): SilpoSession => ({
        connectionId,
        searchProducts: (query, limit) => sessionCall(tools.searchProducts(query, limit)),
        searchProductsBatch: (queries, limit) => sessionCall(tools.searchProductsBatch(queries, limit)),
        productDetails: (slug) => sessionCall(tools.productDetails(slug)),
        readCart: sessionCall(tools.readCart),
        readCartLines: sessionCall(Effect.map(tools.readCartSnapshot, cartEntries)),
        applyCartChanges: (wanted, meta, mode) => sessionCall(applyCartChanges(tools, wanted, meta, mode)),
        undoCartChanges: (recorded) => sessionCall(undoCartChanges(tools, recorded))
      })

      const withSession = <A, E, R>(
        actor: SilpoActor,
        use: (session: SilpoSession) => Effect.Effect<A, E, R>,
        connectionId?: SilpoConnectionId
      ): Effect.Effect<A, E | SilpoAccessError, Exclude<R, Scope.Scope>> =>
        Effect.gen(function* () {
          const stored = yield* resolve(actor, connectionId)
          if (stored.connection.status !== "Connected") {
            yield* Effect.fail(new SilpoReauthorizationRequired({ connectionId: stored.connection.id }))
          }
          const tools = yield* openSession(stored)
          return yield* use(sessionOf(stored.connection.id, tools))
        }).pipe(Effect.scoped)

      const cartConnection = (actor: SilpoActor, connectionId?: SilpoConnectionId) =>
        Effect.map(resolve(actor, connectionId), (stored) => stored.connection)

      const setShared = Effect.fn("SilpoClient.setShared")(function* (actor: SilpoActor, shared: boolean) {
        const own = yield* required(
          usableConnection(yield* store(connections.forMember(actor.memberId)), actor, false),
          new SilpoNotConnected()
        )
        yield* store(connections.setShared(own.connection.id, shared))
      })

      const disconnect = Effect.fn("SilpoClient.disconnect")(function* (actor: SilpoActor) {
        const own = yield* store(connections.forMember(actor.memberId))
        if (Option.isNone(own)) return
        yield* revoke(own.value)
        yield* store(connections.remove(own.value.connection.id))
      })

      /**
       * Through the refresh lock, which stores what it returns, so it cannot write back tokens
       * that a refresh just rotated.
       */
      const reencryptTokens = (id: SilpoConnectionId) =>
        Effect.gen(function* () {
          const before = yield* store(connections.get(id))
          if (Option.isNone(before) || before.value.tokens.keyId === settings.currentKey.id) return false
          yield* locked(
            id,
            Effect.gen(function* () {
              const stored = yield* required(yield* store(connections.get(id)), storeError)
              const tokens = yield* readTokens(stored).pipe(Effect.mapError(() => storeError))
              return encryptTokens(settings, tokens, bindingOf(stored.connection))
            })
          )
          return true
        }).pipe(
          Effect.catchTags({
            SilpoRefreshBusy: () => Effect.fail(new SilpoUnavailable({ reason: "RefreshBusy" })),
            SilpoRefreshInterrupted: () => Effect.succeed(false),
            SilpoConnectionGone: () => Effect.succeed(false),
            SilpoStoreUnavailable: () => Effect.fail(storeError)
          })
        )

      return SilpoClient.of({
        startAuthorization: (actor) => startAuthorization(actor).pipe(logged("connect")),
        completeAuthorization: (actor, pending, callback) =>
          completeAuthorization(actor, pending, callback).pipe(logged("callback")),
        cartConnection: (actor, connectionId) => cartConnection(actor, connectionId).pipe(logged("connection")),
        withSession: (actor, use, connectionId) => withSession(actor, use, connectionId).pipe(logged("session")),
        setShared: (actor, shared) => setShared(actor, shared).pipe(logged("setShared")),
        disconnect: (actor) => disconnect(actor).pipe(logged("disconnect")),
        reencryptTokens: (id) => reencryptTokens(id).pipe(logged("reencrypt"))
      })
    })
  )
}
