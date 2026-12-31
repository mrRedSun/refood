import { assert, describe, it } from "@effect/vitest"
import {
  HouseholdId,
  MemberId,
  SilpoConnectionId,
  SilpoConnectionStore,
  SilpoRefreshInterrupted,
  SilpoRefreshLock,
  type StoredSilpoConnection
} from "@refood/domain"
import { DateTime, Duration, Effect, Exit, Layer, Option, Redacted, Semaphore } from "effect"
import { TestClock } from "effect/testing"
import { randomBytes } from "node:crypto"
import { type AuthorizationServer, SilpoAccessTokens, type SilpoTokens, TokenCipher } from "../src/index.ts"
import { fakeHttp, issuer, json, resource, type Route } from "./support/FakeSilpoAuth.ts"

const connectionId = SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a11")
const householdId = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a12")
const binding = { connectionId, householdId }
const cipher = TokenCipher.make({
  currentKeyId: "k1",
  keys: new Map([["k1", Redacted.make(new Uint8Array(randomBytes(32)))]])
})
const server: AuthorizationServer = {
  issuer,
  authorizationEndpoint: `${issuer}/authorize`,
  tokenEndpoint: `${issuer}/token`,
  registrationEndpoint: Option.none(),
  clientIdMetadataDocuments: false,
  issuerParameterRequired: true
}

/** A store and a lock in memory. The lock lets one refresh run at a time, as the advisory lock does. */
const setup = (route: Route, options: { readonly interrupted?: boolean } = {}) =>
  Effect.gen(function* () {
    const now = yield* DateTime.now
    const initial: SilpoTokens = {
      accessToken: Redacted.make("access-0"),
      refreshToken: Redacted.make("refresh-0"),
      expiresAt: DateTime.addDuration(now, Duration.minutes(30)),
      scope: "cart"
    }
    const rows = new Map<string, StoredSilpoConnection>([
      [
        connectionId,
        {
          connection: {
            id: connectionId,
            memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a13"),
            householdId,
            sharedWithHousehold: false,
            status: "Connected"
          },
          tokens: yield* cipher.encrypt(initial, binding)
        }
      ]
    ])
    const semaphore = yield* Semaphore.make(1)
    const unused = () => Effect.die("not used in these tests")
    const store = Layer.succeed(
      SilpoConnectionStore,
      SilpoConnectionStore.of({
        get: (id) => Effect.sync(() => Option.fromNullishOr(rows.get(id))),
        forMember: unused,
        sharedFor: unused,
        create: unused,
        saveTokens: unused,
        setShared: unused,
        setStatus: (id, status) =>
          Effect.sync(() => {
            const row = rows.get(id)
            if (row !== undefined) rows.set(id, { ...row, connection: { ...row.connection, status } })
          }),
        remove: unused
      })
    )
    const lock = Layer.succeed(
      SilpoRefreshLock,
      SilpoRefreshLock.of({
        run: (id, refresh) =>
          options.interrupted === true
            ? Effect.fail(new SilpoRefreshInterrupted())
            : semaphore.withPermits(1)(
                refresh.pipe(
                  Effect.tap((tokens) =>
                    Effect.sync(() => {
                      const row = rows.get(id)
                      if (row !== undefined) rows.set(id, { ...row, tokens })
                    })
                  ),
                  Effect.asVoid
                )
              )
      })
    )
    const http = fakeHttp(route)
    const layer = SilpoAccessTokens.layer({ server, clientId: "client", resource }).pipe(
      Layer.provide(Layer.mergeAll(store, lock, http.layer, Layer.succeed(TokenCipher, cipher)))
    )
    const service = yield* SilpoAccessTokens.pipe(Effect.provide(layer))
    return { service, rows, seen: http.seen }
  })

const rotating: Route = (request) =>
  request.url === `${issuer}/token`
    ? json({
        access_token: `access-${request.form.get("refresh_token") ?? ""}`,
        token_type: "Bearer",
        expires_in: 1800,
        refresh_token: "refresh-1"
      })
    : undefined

describe("SilpoAccessTokens", () => {
  it.effect("hands out a fresh token without calling Silpo", () =>
    Effect.gen(function* () {
      const { service, seen } = yield* setup(rotating)
      assert.strictEqual(Redacted.value(yield* service.forConnection(connectionId)), "access-0")
      assert.strictEqual(seen.length, 0)
    }).pipe(Effect.scoped)
  )

  it.effect("refreshes once for callers that arrive together, and stores the rotated token", () =>
    Effect.gen(function* () {
      const { service, rows, seen } = yield* setup(rotating)
      yield* TestClock.adjust(Duration.minutes(29.5))
      const tokens = yield* Effect.all(
        Array.from({ length: 5 }, () => service.forConnection(connectionId)),
        { concurrency: "unbounded" }
      )
      assert.deepStrictEqual(
        tokens.map(Redacted.value),
        Array.from({ length: 5 }, () => "access-refresh-0")
      )
      assert.strictEqual(seen.length, 1)
      const stored = yield* Effect.fromNullishOr(rows.get(connectionId))
      const back = yield* cipher.decrypt(stored.tokens, binding)
      assert.strictEqual(Redacted.value(back.refreshToken), "refresh-1")
    }).pipe(Effect.scoped)
  )

  it.effect("asks the Member to connect again when Silpo refuses the refresh token", () =>
    Effect.gen(function* () {
      const { service, rows } = yield* setup(() => json({ error: "invalid_grant" }, 400))
      yield* TestClock.adjust(Duration.minutes(31))
      const exit = yield* Effect.exit(service.forConnection(connectionId))
      assert.deepStrictEqual(
        Exit.isFailure(exit) ? Option.map(Exit.findErrorOption(exit), (error) => error._tag) : Option.none(),
        Option.some("SilpoReauthorizationRequired")
      )
      assert.strictEqual(rows.get(connectionId)?.connection.status, "ReauthorizationRequired")
    }).pipe(Effect.scoped)
  )

  it.effect("treats an unfinished earlier refresh as a lost connection", () =>
    Effect.gen(function* () {
      const { service, rows } = yield* setup(rotating, { interrupted: true })
      yield* TestClock.adjust(Duration.minutes(31))
      const exit = yield* Effect.exit(service.forConnection(connectionId))
      assert.isTrue(Exit.isFailure(exit))
      assert.strictEqual(rows.get(connectionId)?.connection.status, "ReauthorizationRequired")
    }).pipe(Effect.scoped)
  )

  it.effect("keeps the connection when Silpo is only unreachable", () =>
    Effect.gen(function* () {
      const { service, rows } = yield* setup(() => new Response("busy", { status: 503 }))
      yield* TestClock.adjust(Duration.minutes(31))
      const exit = yield* Effect.exit(service.forConnection(connectionId))
      assert.deepStrictEqual(
        Exit.isFailure(exit) ? Option.map(Exit.findErrorOption(exit), (error) => error._tag) : Option.none(),
        Option.some("SilpoAuthUnavailable")
      )
      assert.strictEqual(rows.get(connectionId)?.connection.status, "Connected")
    }).pipe(Effect.scoped)
  )
})
