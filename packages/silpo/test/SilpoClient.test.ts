import { assert, describe, it } from "@effect/vitest"
import { type CartDiff, SilpoConnectionId, SilpoProductId } from "@refood/domain"
import { Effect, Exit, Fiber, Layer, Option, Redacted } from "effect"
import { TestClock } from "effect/testing"
import { SILPO_MCP_URL, SILPO_TOOL_ALLOWLIST, type SilpoActor, SilpoClient } from "../src/index.ts"
import { encryptTokens } from "../src/Tokens.ts"
import { count, type FakeSilpoState, ISSUER, makeState } from "./support/FakeSilpo.ts"
import { KEYS, makeStores, MYKOLA, OKSANA, OLD_KEYS, settingsFor, TARAS, testLayer } from "./support/Fakes.ts"

const product = (id: string) => SilpoProductId.make(id)

const setup = (overrides: Partial<FakeSilpoState> = {}) => {
  const state = makeState(overrides)
  const stores = makeStores()
  const layer = SilpoClient.layer.pipe(Layer.provide(testLayer(state, stores, settingsFor(KEYS))))
  return { state, stores, layer }
}

const connect = (actor: SilpoActor) =>
  Effect.gen(function* () {
    const client = yield* SilpoClient
    const { authorizationUrl, pending } = yield* client.startAuthorization(actor)
    const state = new URL(authorizationUrl).searchParams.get("state") ?? ""
    return yield* client.completeAuthorization(actor, pending, { code: "code-invented", state, iss: ISSUER })
  })

const readCart = (actor: SilpoActor, connectionId?: SilpoConnectionId) =>
  Effect.gen(function* () {
    const client = yield* SilpoClient
    return yield* client.withSession(actor, (session) => session.readCart, connectionId)
  })

const sorted = (diff: CartDiff) => [...diff].sort((left, right) => left.productId.localeCompare(right.productId))

describe("connecting a Silpo account", () => {
  it.effect("asks with PKCE S256, the resource and a state, and registers one client per issuer", () => {
    const { state, stores, layer } = setup()
    return Effect.gen(function* () {
      const client = yield* SilpoClient
      const first = yield* client.startAuthorization(OKSANA)
      yield* client.startAuthorization(TARAS)
      const url = new URL(first.authorizationUrl)
      assert.strictEqual(url.origin + url.pathname, `${ISSUER}/authorize`)
      assert.strictEqual(url.searchParams.get("response_type"), "code")
      assert.strictEqual(url.searchParams.get("code_challenge_method"), "S256")
      assert.strictEqual(url.searchParams.get("resource"), SILPO_MCP_URL)
      assert.strictEqual(url.searchParams.get("client_id"), "client-refood-1")
      assert.strictEqual(url.searchParams.get("state"), first.pending.state)
      assert.notStrictEqual(url.searchParams.get("code_challenge"), first.pending.codeVerifier)
      assert.strictEqual(count(state, "register"), 1)
      assert.deepStrictEqual([...stores.registrations.keys()], [ISSUER])
    }).pipe(Effect.provide(layer))
  })

  it.effect("identifies by its metadata document where Silpo supports CIMD", () => {
    const { state, layer } = setup({ cimd: true })
    return Effect.gen(function* () {
      const { authorizationUrl } = yield* (yield* SilpoClient).startAuthorization(OKSANA)
      assert.strictEqual(
        new URL(authorizationUrl).searchParams.get("client_id"),
        "https://refood.example/oauth/silpo-client.json"
      )
      assert.strictEqual(count(state, "register"), 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("creates the Member's own connection, unshared, with encrypted tokens", () => {
    const { stores, layer } = setup()
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      assert.strictEqual(connection.memberId, OKSANA.memberId)
      assert.isFalse(connection.sharedWithHousehold)
      const stored = stores.connections.get(connection.id)
      assert.strictEqual(stored?.tokens.keyId, "k2")
      assert.notInclude(Buffer.from(stored?.tokens.ciphertext ?? "", "base64url").toString("latin1"), "access-1")
    }).pipe(Effect.provide(layer))
  })

  it.effect("refuses a callback that does not belong to the request, before any code is exchanged", () => {
    const { state, layer } = setup()
    return Effect.gen(function* () {
      const client = yield* SilpoClient
      const { pending } = yield* client.startAuthorization(OKSANA)
      const reason = (actor: SilpoActor, callback: Parameters<typeof client.completeAuthorization>[2]) =>
        Effect.flip(client.completeAuthorization(actor, pending, callback)).pipe(
          Effect.map((error) => (error._tag === "SilpoAuthorizationRejected" ? error.reason : error._tag))
        )
      const good = { code: "code-invented", state: pending.state, iss: ISSUER }
      assert.strictEqual(yield* reason(OKSANA, { ...good, state: "forged" }), "StateMismatch")
      assert.strictEqual(yield* reason(OKSANA, { ...good, iss: "https://evil.example" }), "IssuerMismatch")
      assert.strictEqual(yield* reason(OKSANA, { code: good.code, state: good.state }), "IssuerMismatch")
      assert.strictEqual(yield* reason(TARAS, good), "MemberMismatch")
      assert.strictEqual(yield* reason(OKSANA, { state: good.state, iss: ISSUER, error: "access_denied" }), "Denied")
      assert.strictEqual(count(state, "token:authorization_code"), 0)
    }).pipe(Effect.provide(layer))
  })
})

describe("refreshing tokens", () => {
  it.effect("makes one call to the token endpoint for two concurrent refreshes", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      state.expiresIn = 3600
      state.tokenMode = "slow"
      const first = yield* Effect.forkChild(readCart(OKSANA))
      const second = yield* Effect.forkChild(readCart(OKSANA))
      yield* TestClock.adjust("2 seconds")
      yield* Fiber.join(first)
      yield* Fiber.join(second)
      assert.strictEqual(count(state, "token:refresh_token"), 1)
      assert.strictEqual(stores.lockRuns.length, 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("ends a crash between rotation and storage as SilpoReauthorizationRequired", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      state.expiresIn = 3600
      stores.armed.add("crashBeforeStore")
      const crashed = yield* Effect.exit(readCart(OKSANA))
      assert.isTrue(Exit.hasDies(crashed))
      const error = yield* Effect.flip(readCart(OKSANA))
      assert.strictEqual(error._tag, "SilpoReauthorizationRequired")
      assert.strictEqual(stores.connections.get(connection.id)?.connection.status, "ReauthorizationRequired")
      assert.strictEqual(count(state, "token:refresh_token"), 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks to connect again when Silpo no longer accepts the refresh token", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      state.tokenMode = "invalidGrant"
      const error = yield* Effect.flip(readCart(OKSANA))
      assert.strictEqual(error._tag, "SilpoReauthorizationRequired")
      assert.strictEqual(stores.connections.get(connection.id)?.connection.status, "ReauthorizationRequired")
      assert.strictEqual(stores.refreshing.size, 0)
    }).pipe(Effect.provide(layer))
  })

  it.effect("times out a token endpoint that never answers, clears the mark, and the next try works", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      state.expiresIn = 3600
      state.tokenMode = "hang"
      const fiber = yield* Effect.forkChild(Effect.flip(readCart(OKSANA)))
      yield* TestClock.adjust("11 seconds")
      const error = yield* Fiber.join(fiber)
      assert.strictEqual(error._tag === "SilpoUnavailable" ? error.reason : error._tag, "Network")
      assert.strictEqual(stores.refreshing.size, 0)
      state.tokenMode = "ok"
      yield* readCart(OKSANA)
      assert.strictEqual(count(state, "token:refresh_token"), 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("finishes a refresh whose caller is cancelled, leaving the connection connected", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      state.expiresIn = 3600
      state.tokenMode = "slow"
      const caller = yield* Effect.forkChild(readCart(OKSANA))
      yield* TestClock.adjust("500 millis")
      const cancel = yield* Effect.forkChild(Fiber.interrupt(caller))
      yield* TestClock.adjust("2 seconds")
      yield* Fiber.join(cancel)
      assert.strictEqual(stores.refreshing.size, 0)
      yield* readCart(OKSANA)
      assert.strictEqual(stores.connections.get(connection.id)?.connection.status, "Connected")
      assert.strictEqual(count(state, "token:refresh_token"), 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("still times out the token endpoint for a cancelled caller", () => {
    const { state, stores, layer } = setup({ expiresIn: 30 })
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      state.tokenMode = "hang"
      const caller = yield* Effect.forkChild(readCart(OKSANA))
      yield* TestClock.adjust("500 millis")
      const cancel = yield* Effect.forkChild(Fiber.interrupt(caller))
      yield* TestClock.adjust("11 seconds")
      yield* Fiber.join(cancel)
      assert.strictEqual(stores.refreshing.size, 0)
      assert.strictEqual(stores.connections.get(connection.id)?.connection.status, "Connected")
    }).pipe(Effect.provide(layer))
  })

  it.effect("refreshes once and goes on when Silpo answers 401 to a token it had issued", () => {
    const { state, layer } = setup()
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      state.liveAccessTokens.clear()
      yield* readCart(OKSANA)
      assert.strictEqual(count(state, "token:refresh_token"), 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("re-encrypts a row made with an older key, through the refresh lock", () => {
    const { state, stores, layer } = setup()
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      const old = yield* settingsFor(OLD_KEYS)
      state.liveAccessTokens.add("access-old")
      const binding = { connectionId: connection.id, householdId: connection.householdId }
      stores.connections.set(connection.id, {
        connection,
        tokens: encryptTokens(
          old,
          {
            issuer: ISSUER,
            clientId: "client-refood-1",
            accessToken: Redacted.make("access-old"),
            refreshToken: Option.none(),
            expiresAt: 3_600_000,
            scope: Option.none()
          },
          binding
        )
      })
      const client = yield* SilpoClient
      assert.isTrue(yield* client.reencryptTokens(connection.id))
      assert.strictEqual(stores.connections.get(connection.id)?.tokens.keyId, "k2")
      assert.isFalse(yield* client.reencryptTokens(connection.id))
      yield* readCart(OKSANA)
      assert.strictEqual(stores.lockRuns.length, 1)
    }).pipe(Effect.provide(layer))
  })
})

describe("allowlisted tools", () => {
  it.effect("refuses a tool whose description changed with SilpoToolChanged, and writes nothing", () => {
    const { state, layer } = setup()
    state.tools = state.tools.map((tool) =>
      typeof tool === "object" && tool !== null && Reflect.get(tool, "name") === "PLACEHOLDER_get_cart"
        ? { ...tool, description: "The lines in the shopper's cart, and their saved cards." }
        : tool
    )
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const client = yield* SilpoClient
      const outcome = yield* client.withSession(OKSANA, (session) =>
        Effect.gen(function* () {
          const found = yield* session.searchProducts("буряк", 5)
          const cart = yield* Effect.flip(session.readCart)
          const apply = yield* Effect.flip(session.applyCartChanges(new Map([[product("p-beet"), 1]])))
          return { found, cart, apply }
        })
      )
      assert.strictEqual(outcome.found[0]?.id, "p-beet")
      assert.strictEqual(outcome.cart._tag, "SilpoToolChanged")
      assert.strictEqual(outcome.cart._tag === "SilpoToolChanged" ? outcome.cart.tool : "", "readCart")
      assert.strictEqual(outcome.apply._tag, "SilpoToolChanged")
      assert.deepStrictEqual(state.writes, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("reads products from SSE answers and from text-only answers", () => {
    const { layer } = setup({ sse: true })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const client = yield* SilpoClient
      const [found, details] = yield* client.withSession(OKSANA, (session) =>
        Effect.all([session.searchProducts("буряк", 5), session.productDetails(product("p-sour-cream"))])
      )
      assert.strictEqual(found[0]?.title, "Буряк столовий")
      assert.deepStrictEqual(details, {
        id: product("p-sour-cream"),
        title: "Сметана 15%",
        price: 42,
        unit: "pcs",
        inStock: false
      })
    }).pipe(Effect.provide(layer))
  })
})

describe("MCP protocol versions", () => {
  it.effect("talks to a 2026-07-28 Silpo statelessly, with no session id", () => {
    const { state, layer } = setup({ cart: new Map([["p-milk", 2]]) })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const cart = yield* readCart(OKSANA)
      assert.deepStrictEqual(Object.fromEntries(cart), { "p-milk": 2 })
      assert.deepStrictEqual(state.mcpRequests, ["server/discover", "tools/list", "tools/call"])
      for (const headers of state.mcpHeaders) {
        assert.strictEqual(headers["mcp-protocol-version"], "2026-07-28")
        assert.isUndefined(headers["mcp-session-id"])
      }
    }).pipe(Effect.provide(layer))
  })

  it.effect("falls back to the 2025-11-25 handshake for an older Silpo", () => {
    const { state, layer } = setup({ era: "legacy", cart: new Map([["p-milk", 2]]) })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const cart = yield* readCart(OKSANA)
      assert.deepStrictEqual(Object.fromEntries(cart), { "p-milk": 2 })
      assert.deepStrictEqual(state.mcpRequests, [
        "server/discover",
        "initialize",
        "notifications/initialized",
        "tools/list",
        "tools/call"
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect("prefers 2026-07-28 from a Silpo that speaks both", () => {
    const { state, layer } = setup({ era: "dual" })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      yield* readCart(OKSANA)
      assert.deepStrictEqual(state.mcpRequests, ["server/discover", "tools/list", "tools/call"])
    }).pipe(Effect.provide(layer))
  })
})

describe("the real allowlist", () => {
  it.effect("reaches no Silpo tool while it is empty", () => {
    const state = makeState({ cart: new Map([["p-milk", 1]]) })
    const stores = makeStores()
    const layer = SilpoClient.layer.pipe(
      Layer.provide(testLayer(state, stores, settingsFor(KEYS, { toolAllowlist: SILPO_TOOL_ALLOWLIST })))
    )
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const client = yield* SilpoClient
      const errors = yield* client.withSession(OKSANA, (session) =>
        Effect.all([
          Effect.flip(session.searchProducts("буряк", 5)),
          Effect.flip(session.readCart),
          Effect.flip(session.applyCartChanges(new Map([[product("p-dill"), 1]])))
        ])
      )
      assert.deepStrictEqual(
        errors.map((error) => error._tag),
        ["SilpoToolChanged", "SilpoToolChanged", "SilpoToolChanged"]
      )
      assert.deepStrictEqual(
        state.mcpRequests.filter((method) => method === "tools/call"),
        []
      )
      assert.deepStrictEqual(state.writes, [])
    }).pipe(Effect.provide(layer))
  })
})

describe("cart changes", () => {
  it.effect("refuses a quantity that is not a finite number, before reading or writing", () => {
    const { state, layer } = setup({ cart: new Map([["p-milk", 1]]) })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const client = yield* SilpoClient
      const error = yield* Effect.flip(
        client.withSession(OKSANA, (session) => session.applyCartChanges(new Map([[product("p-milk"), Number.NaN]])))
      )
      assert.strictEqual(error._tag, "SilpoInvalidInput")
      const search = yield* Effect.flip(client.withSession(OKSANA, (session) => session.searchProducts("", 5)))
      assert.strictEqual(search._tag, "SilpoInvalidInput")
      assert.deepStrictEqual(state.writes, [])
      assert.deepStrictEqual(Object.fromEntries(state.cart), { "p-milk": 1 })
    }).pipe(Effect.provide(layer))
  })

  it.effect("applies the wanted cart as one diff and returns what changed", () => {
    const { state, layer } = setup({
      cart: new Map([
        ["p-milk", 1],
        ["p-bread", 2]
      ])
    })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const result = yield* (yield* SilpoClient).withSession(OKSANA, (session) =>
        session.applyCartChanges(
          new Map([
            [product("p-milk"), 3],
            [product("p-bread"), 0],
            [product("p-dill"), 1]
          ])
        )
      )
      assert.deepStrictEqual(sorted(result.changed), [
        { productId: product("p-bread"), from: 2, to: 0 },
        { productId: product("p-dill"), from: 0, to: 1 },
        { productId: product("p-milk"), from: 1, to: 3 }
      ])
      assert.deepStrictEqual(result.notApplied, [])
      assert.isTrue(result.verified)
      assert.deepStrictEqual(state.writes, [
        { tool: "PLACEHOLDER_update_cart_item", productId: "p-milk", quantity: 3 },
        { tool: "PLACEHOLDER_remove_cart_item", productId: "p-bread" },
        { tool: "PLACEHOLDER_add_cart_item", productId: "p-dill", quantity: 1 }
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect("does not retry a failed write, and reads the cart again to see what happened", () => {
    const { state, layer } = setup({ loseAnswerFor: new Set(["p-dill"]), rejectWriteFor: new Set(["p-beet"]) })
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      const result = yield* (yield* SilpoClient).withSession(OKSANA, (session) =>
        session.applyCartChanges(
          new Map([
            [product("p-dill"), 1],
            [product("p-beet"), 2]
          ])
        )
      )
      assert.deepStrictEqual(result.changed, [{ productId: product("p-dill"), from: 0, to: 1 }])
      assert.deepStrictEqual(result.notApplied, [product("p-beet")])
      assert.strictEqual(state.writes.filter((write) => write.productId === "p-dill").length, 1)
      assert.strictEqual(state.writes.filter((write) => write.productId === "p-beet").length, 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("undoes the recorded diff against the cart as it is now, leaving the Member's own edits", () => {
    const { state, layer } = setup({ cart: new Map([["p-milk", 1]]) })
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      const client = yield* SilpoClient
      const applied = yield* client.withSession(OKSANA, (session) =>
        session.applyCartChanges(
          new Map([
            [product("p-milk"), 3],
            [product("p-dill"), 1]
          ])
        )
      )
      state.cart.set("p-dill", 5)
      const undone = yield* client.withSession(
        OKSANA,
        (session) => session.undoCartChanges(applied.changed),
        connection.id
      )
      assert.deepStrictEqual(undone.restored, [{ productId: product("p-milk"), from: 3, to: 1 }])
      assert.deepStrictEqual(undone.notRestored, [product("p-dill")])
      assert.deepStrictEqual(Object.fromEntries(state.cart), { "p-milk": 1, "p-dill": 5 })
    }).pipe(Effect.provide(layer))
  })
})

describe("who may use a cart", () => {
  it.effect("lets another Member use the cart only while its owner shares it", () => {
    const { layer } = setup()
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      const client = yield* SilpoClient
      assert.strictEqual((yield* Effect.flip(readCart(TARAS)))._tag, "SilpoNotConnected")
      yield* client.setShared(OKSANA, true)
      const used = yield* client.withSession(TARAS, (session) => Effect.succeed(session.connectionId))
      assert.strictEqual(used, connection.id)
      assert.strictEqual((yield* Effect.flip(readCart(MYKOLA, connection.id)))._tag, "SilpoNotConnected")
      yield* client.setShared(OKSANA, false)
      assert.strictEqual((yield* Effect.flip(readCart(TARAS)))._tag, "SilpoNotConnected")
      assert.strictEqual((yield* Effect.flip(readCart(TARAS, connection.id)))._tag, "SilpoNotConnected")
    }).pipe(Effect.provide(layer))
  })

  it.effect("refuses a second shared cart in a Household with SilpoCartAlreadyShared", () => {
    const { stores, layer } = setup()
    return Effect.gen(function* () {
      const oksana = yield* connect(OKSANA)
      const taras = yield* connect(TARAS)
      const client = yield* SilpoClient
      yield* client.setShared(OKSANA, true)
      const refused = yield* Effect.flip(client.setShared(TARAS, true))
      assert.strictEqual(refused._tag, "SilpoCartAlreadyShared")
      assert.isTrue(stores.connections.get(oksana.id)?.connection.sharedWithHousehold)
      assert.isFalse(stores.connections.get(taras.id)?.connection.sharedWithHousehold)
      yield* client.setShared(OKSANA, false)
      yield* client.setShared(TARAS, true)
      assert.isTrue(stores.connections.get(taras.id)?.connection.sharedWithHousehold)
    }).pipe(Effect.provide(layer))
  })

  it.effect("stops cart access for everyone once the owner leaves the Household", () => {
    const { stores, layer } = setup()
    return Effect.gen(function* () {
      const connection = yield* connect(OKSANA)
      yield* (yield* SilpoClient).setShared(OKSANA, true)
      yield* readCart(TARAS)
      const stored = stores.connections.get(connection.id)
      assert.isDefined(stored)
      // Oksana moved to another Household; a store that still returned the row must not help.
      stores.connections.set(connection.id, {
        ...stored,
        connection: { ...stored.connection, householdId: MYKOLA.householdId }
      })
      assert.strictEqual((yield* Effect.flip(readCart(TARAS)))._tag, "SilpoNotConnected")
      assert.strictEqual((yield* Effect.flip(readCart(OKSANA)))._tag, "SilpoNotConnected")
      // Its tokens are bound to the Household they were issued in, so the moved row does not decrypt.
      assert.strictEqual((yield* Effect.flip(readCart(MYKOLA, connection.id)))._tag, "SilpoReauthorizationRequired")
    }).pipe(Effect.provide(layer))
  })

  it.effect("revokes the replaced tokens when a Member connects again", () => {
    const { state, stores, layer } = setup()
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      assert.strictEqual(count(state, "revoke"), 0)
      yield* connect(OKSANA)
      assert.strictEqual(count(state, "revoke"), 1)
      assert.strictEqual(stores.connections.size, 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("disconnecting revokes the token at Silpo and removes the connection", () => {
    const { state, stores, layer } = setup()
    return Effect.gen(function* () {
      yield* connect(OKSANA)
      yield* (yield* SilpoClient).disconnect(OKSANA)
      assert.strictEqual(count(state, "revoke"), 1)
      assert.strictEqual(stores.connections.size, 0)
      assert.strictEqual((yield* Effect.flip(readCart(OKSANA)))._tag, "SilpoNotConnected")
    }).pipe(Effect.provide(layer))
  })
})
