import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Option, Redacted, Schema } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { SILPO_MCP_URL, SILPO_TOOL_ALLOWLIST } from "../src/index.ts"
import { encodeHeaderValue, openMcpSession, paramHeaders } from "../src/Mcp.ts"
import { makeTools } from "../src/Tools.ts"
import { CART_ID } from "./support/FakeSilpo.ts"

const Exchange = Schema.Struct({
  method: Schema.String,
  status: Schema.Int,
  headers: Schema.Record(Schema.String, Schema.String),
  body: Schema.String
})
type Exchange = typeof Exchange.Type

const Recording = Schema.Struct({ exchanges: Schema.Array(Exchange) })

const recording = (name: string): readonly Exchange[] =>
  Schema.decodeUnknownSync(Recording)(
    JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", `mcp-exchange-${name}.json`), "utf8"))
  ).exchanges

const legacy = recording("2025-11-25")
const modern = recording("2026-07-28")

interface Seen {
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
  readonly body: unknown
}

const bodyOf = (request: HttpClientRequest.HttpClientRequest): unknown =>
  request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : undefined

const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined

const methodOf = (request: HttpClientRequest.HttpClientRequest): string => {
  if (request.method === "DELETE") return "DELETE"
  const method = field(bodyOf(request), "method")
  return typeof method === "string" ? method : ""
}

/** Replays the exchanges in order, and refuses a request that is out of order. */
const replay = (seen: Seen[], exchanges: readonly Exchange[], prefix = "") =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      const method = methodOf(request)
      seen.push({ method, headers: request.headers, body: method === "DELETE" ? undefined : bodyOf(request) })
      if (method === "DELETE") return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))
      const next = exchanges[seen.filter((entry) => entry.method !== "DELETE").length - 1]
      if (next?.method !== method) {
        return HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 500 }))
      }
      return HttpClientResponse.fromWeb(
        request,
        new Response(next.status === 202 ? null : prefix + next.body, { status: next.status, headers: next.headers })
      )
    })
  )

const token = Redacted.make("access-invented")

/** Lists tools, reads one cart by id, and returns its line count and negotiated version. */
const readOnce = (http: HttpClient.HttpClient) =>
  Effect.scoped(
    Effect.gen(function* () {
      const session = yield* openMcpSession(http, SILPO_MCP_URL, token)
      const listed = yield* session.listTools
      assert.deepStrictEqual(
        listed.map((tool) => tool.name),
        ["silpo_get_shopping_cart_by_id"]
      )
      const tools = makeTools(session, new Set(["readCart"]), SILPO_TOOL_ALLOWLIST)
      const snapshot = yield* tools.readCartById(CART_ID)
      return { version: session.protocolVersion, count: snapshot.lines.size }
    })
  )

const reasonOf = (error: { readonly _tag: string; readonly reason?: string }): string => error.reason ?? error._tag
const codeOf = (error: { readonly _tag: string; readonly code?: number }): number | undefined => error.code

/** A discover answer of `body`, then the exchanges in `rest`. */
const withDiscover = (status: number, body: unknown, rest: readonly Exchange[]): Exchange[] => [
  { method: "server/discover", status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
  ...rest
]

const afterDiscover = legacy.slice(1)

const open = (exchanges: readonly Exchange[]) =>
  Effect.flip(Effect.scoped(openMcpSession(replay([], exchanges), SILPO_MCP_URL, token)))

describe("MCP version negotiation", () => {
  it.effect("speaks 2026-07-28 statelessly when server/discover lists it", () =>
    Effect.gen(function* () {
      const seen: Seen[] = []
      const { version, count } = yield* readOnce(replay(seen, modern))
      assert.strictEqual(version, "2026-07-28")
      assert.strictEqual(count, 1)
      assert.deepStrictEqual(
        seen.map((entry) => entry.method),
        ["server/discover", "tools/list", "tools/call"]
      )
      for (const entry of seen) {
        assert.strictEqual(entry.headers["mcp-protocol-version"], "2026-07-28")
        assert.strictEqual(entry.headers["mcp-method"], entry.method)
        assert.isUndefined(entry.headers["mcp-session-id"])
        assert.strictEqual(entry.headers["authorization"], "Bearer access-invented")
        const meta = field(field(entry.body, "params"), "_meta")
        assert.strictEqual(field(meta, "io.modelcontextprotocol/protocolVersion"), "2026-07-28")
        assert.deepStrictEqual(field(meta, "io.modelcontextprotocol/clientCapabilities"), {})
        assert.deepStrictEqual(field(meta, "io.modelcontextprotocol/clientInfo"), { name: "refood", version: "1.0.0" })
      }
      assert.isUndefined(seen[1]?.headers["mcp-name"])
      assert.strictEqual(seen[2]?.headers["mcp-name"], "silpo_get_shopping_cart_by_id")
    })
  )

  it.effect("falls back to initialize at 2025-11-25 when server/discover is turned away", () =>
    Effect.gen(function* () {
      const seen: Seen[] = []
      const { version, count } = yield* readOnce(replay(seen, legacy))
      assert.strictEqual(version, "2025-11-25")
      assert.strictEqual(count, 1)
      assert.deepStrictEqual(
        seen.map((entry) => entry.method),
        ["server/discover", "initialize", "notifications/initialized", "tools/list", "tools/call", "DELETE"]
      )
      assert.strictEqual(field(field(seen[1]?.body, "params"), "protocolVersion"), "2025-11-25")
      assert.isUndefined(seen[1]?.headers["mcp-protocol-version"])
      for (const entry of seen.slice(2)) {
        assert.strictEqual(entry.headers["mcp-protocol-version"], "2025-11-25")
        assert.strictEqual(entry.headers["mcp-session-id"], "session-invented-1")
        assert.strictEqual(entry.headers["authorization"], "Bearer access-invented")
      }
    })
  )

  it.effect("falls back on a plain 404, and on a method-not-found error", () =>
    Effect.gen(function* () {
      const plain: Exchange[] = [{ method: "server/discover", status: 404, headers: {}, body: "" }, ...afterDiscover]
      assert.strictEqual((yield* readOnce(replay([], plain))).version, "2025-11-25")
      const notFound = withDiscover(
        200,
        { jsonrpc: "2.0", id: 1, error: { code: -32601, message: "Method not found" } },
        afterDiscover
      )
      assert.strictEqual((yield* readOnce(replay([], notFound))).version, "2025-11-25")
    })
  )

  it.effect("uses 2025-11-25 when server/discover lists only that, or refuses 2026-07-28 for it", () =>
    Effect.gen(function* () {
      const listsOlder = withDiscover(
        200,
        { jsonrpc: "2.0", id: 1, result: { supportedVersions: ["2025-11-25"], capabilities: {} } },
        afterDiscover
      )
      assert.strictEqual((yield* readOnce(replay([], listsOlder))).version, "2025-11-25")
      const unsupported = withDiscover(
        400,
        {
          jsonrpc: "2.0",
          id: 1,
          error: { code: -32022, message: "Unsupported", data: { supported: ["2025-11-25"], requested: "2026-07-28" } }
        },
        afterDiscover
      )
      assert.strictEqual((yield* readOnce(replay([], unsupported))).version, "2025-11-25")
    })
  )

  it.effect("refuses a server that speaks no version refood supports, keeping the JSON-RPC code", () =>
    Effect.gen(function* () {
      const listsNeither = yield* open(
        withDiscover(
          200,
          { jsonrpc: "2.0", id: 1, result: { supportedVersions: ["2099-01-01"], capabilities: {} } },
          []
        )
      )
      assert.strictEqual(reasonOf(listsNeither), "ProtocolVersion")

      const refusesBoth = yield* open(
        withDiscover(
          400,
          {
            jsonrpc: "2.0",
            id: 1,
            error: { code: -32022, message: "Unsupported", data: { supported: ["2099-01-01"] } }
          },
          []
        )
      )
      assert.strictEqual(reasonOf(refusesBoth), "ProtocolVersion")
      assert.strictEqual(codeOf(refusesBoth), -32022)

      const headerMismatch = yield* open(
        withDiscover(400, { jsonrpc: "2.0", id: 1, error: { code: -32020, message: "Header mismatch" } }, [])
      )
      assert.strictEqual(reasonOf(headerMismatch), "RpcError")
      assert.strictEqual(codeOf(headerMismatch), -32020)

      const [discover, initialize, ...rest] = legacy
      assert.isDefined(discover)
      assert.isDefined(initialize)
      const older = { ...initialize, body: initialize.body.replace("2025-11-25", "2025-06-18") }
      assert.strictEqual(reasonOf(yield* open([discover, older, ...rest])), "ProtocolVersion")
    })
  )
})

describe("MCP over Streamable HTTP", () => {
  const [discover, list, call] = modern

  it.effect("keeps a JSON-RPC error's code, read from an error event on an SSE stream", () =>
    Effect.gen(function* () {
      assert.isDefined(discover)
      assert.isDefined(list)
      const failing: Exchange = {
        method: "tools/call",
        status: 200,
        headers: { "content-type": "text/event-stream" },
        body: `event: error\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 3, error: { code: -32602, message: "Invalid params" } })}\n\n`
      }
      const error = yield* Effect.flip(readOnce(replay([], [discover, list, failing])))
      assert.strictEqual(reasonOf(error), "RpcError")
      assert.strictEqual(codeOf(error), -32602)
    })
  )

  it.effect("refuses a result that asks for more input, since refood declares no capabilities", () =>
    Effect.gen(function* () {
      assert.isDefined(discover)
      assert.isDefined(list)
      const asking: Exchange = {
        method: "tools/call",
        status: 200,
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 3, result: { resultType: "input_required", inputRequests: {} } })
      }
      assert.strictEqual(reasonOf(yield* Effect.flip(readOnce(replay([], [discover, list, asking])))), "InputRequired")
    })
  )

  /** The legacy recording with every JSON answer to a request sent as SSE, after `before`. */
  const legacyAsSse = (before: (id: unknown) => string): Exchange[] =>
    legacy.map((exchange) => {
      if (exchange.method === "server/discover" || exchange.headers["content-type"] !== "application/json") {
        return exchange
      }
      const id = field(JSON.parse(exchange.body), "id")
      return {
        ...exchange,
        headers: { ...exchange.headers, "content-type": "text/event-stream" },
        body: `${before(id)}event: message\ndata: ${exchange.body}\n\n`
      }
    })

  it.effect("skips the empty event a 2025-11-25 server sends first, and keep-alives", () =>
    Effect.gen(function* () {
      const primed = legacyAsSse(() => "id: 1\ndata: \n\n: keep-alive\n\ndata:\n\nevent: ping\ndata:  \n\n")
      assert.strictEqual((yield* readOnce(replay([], primed))).count, 1)
    })
  )

  it.effect("ignores a server request whose id equals ours, and a message with no result or error", () =>
    Effect.gen(function* () {
      const event = (message: unknown) => `data: ${JSON.stringify(message)}\n\n`
      const asking = legacyAsSse(
        (id) =>
          event({ jsonrpc: "2.0", id, method: "ping" }) +
          event({ jsonrpc: "2.0", id, method: "sampling/createMessage", params: {}, result: {} }) +
          event({ jsonrpc: "2.0", id })
      )
      assert.strictEqual((yield* readOnce(replay([], asking))).count, 1)
    })
  )

  it.effect("ends the session when the initialized notification fails", () =>
    Effect.gen(function* () {
      const seen: Seen[] = []
      const failing = legacy.map((exchange) =>
        exchange.method === "notifications/initialized" ? { ...exchange, status: 500 } : exchange
      )
      const error = yield* Effect.flip(Effect.scoped(openMcpSession(replay(seen, failing), SILPO_MCP_URL, token)))
      assert.strictEqual(reasonOf(error), "HttpStatus")
      assert.strictEqual(seen.at(-1)?.method, "DELETE")
      assert.strictEqual(seen.at(-1)?.headers["mcp-session-id"], "session-invented-1")
    })
  )

  it.effect("stops reading a response larger than the limit", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.scoped(openMcpSession(replay([], modern, " ".repeat(3 * 1024 * 1024)), SILPO_MCP_URL, token))
      )
      assert.strictEqual(reasonOf(error), "ResponseTooLarge")
    })
  )

  it.effect("reads a 401 as unauthorized, so the caller can refresh", () =>
    Effect.gen(function* () {
      const unauthorized = HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 401 })))
      )
      const error = yield* Effect.flip(Effect.scoped(openMcpSession(unauthorized, SILPO_MCP_URL, token)))
      assert.strictEqual(error._tag, "McpUnauthorized")
    })
  )

  it.effect("mirrors an annotated argument into its Mcp-Param header on tools/call", () =>
    Effect.gen(function* () {
      assert.isDefined(discover)
      assert.isDefined(list)
      assert.isDefined(call)
      const annotated: Exchange = {
        ...list,
        body: list.body.replace(
          '"shoppingCartId":{"type":"string",',
          '"shoppingCartId":{"type":"string","x-mcp-header":"CartId",'
        )
      }
      assert.notStrictEqual(annotated.body, list.body)
      const seen: Seen[] = []
      yield* Effect.scoped(
        Effect.gen(function* () {
          const session = yield* openMcpSession(replay(seen, [discover, annotated, call]), SILPO_MCP_URL, token)
          yield* session.listTools
          yield* session.callTool("silpo_get_shopping_cart_by_id", { shoppingCartId: CART_ID })
        })
      )
      assert.strictEqual(seen[2]?.headers["mcp-param-cartid"], encodeHeaderValue(CART_ID))
    })
  )
})

describe("2026-07-28 header values", () => {
  it("encodes a value that is not plain ASCII, or looks like the sentinel, as Base64", () => {
    assert.strictEqual(encodeHeaderValue("us-west1"), "us-west1")
    assert.strictEqual(encodeHeaderValue("Hello, 世界"), "=?base64?SGVsbG8sIOS4lueVjA==?=")
    assert.strictEqual(encodeHeaderValue(" padded "), "=?base64?IHBhZGRlZCA=?=")
    assert.strictEqual(encodeHeaderValue("line1\nline2"), "=?base64?bGluZTEKbGluZTI=?=")
    assert.strictEqual(encodeHeaderValue("=?base64?literal?="), "=?base64?PT9iYXNlNjQ/bGl0ZXJhbD89?=")
  })

  it("finds x-mcp-header parameters reached through properties, and refuses misplaced ones", () => {
    const store = { type: "string", "x-mcp-header": "Store" }
    const objectOf = (properties: Record<string, unknown>) => ({ type: "object", properties })
    assert.deepStrictEqual(
      paramHeaders(objectOf({ where: objectOf({ store }) })),
      Option.some([{ path: ["where", "store"], header: "Store" }])
    )
    assert.isTrue(Option.isNone(paramHeaders(objectOf({ price: { ...store, type: "number" } }))))
    assert.isTrue(Option.isNone(paramHeaders(objectOf({ a: store, b: { ...store, "x-mcp-header": "store" } }))))
    assert.isTrue(Option.isNone(paramHeaders(objectOf({ a: { ...store, "x-mcp-header": "bad name" } }))))
    assert.isTrue(Option.isNone(paramHeaders(objectOf({ list: { type: "array", items: store } }))))
  })
})
