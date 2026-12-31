import { readFileSync } from "node:fs"
import { join } from "node:path"
import { assert, describe, it } from "@effect/vitest"
import { Effect, Redacted, Schema } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { SILPO_MCP_URL } from "../src/index.ts"
import { openMcpSession } from "../src/Mcp.ts"
import { makeTools } from "../src/Tools.ts"

const Recording = Schema.Struct({
  exchanges: Schema.Array(
    Schema.Struct({
      method: Schema.String,
      status: Schema.Int,
      headers: Schema.Record(Schema.String, Schema.String),
      body: Schema.String
    })
  )
})

const recording = Schema.decodeUnknownSync(Recording)(
  JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "mcp-exchange.json"), "utf8"))
)

interface Seen {
  readonly method: string
  readonly headers: Readonly<Record<string, string>>
}

const methodOf = (request: HttpClientRequest.HttpClientRequest): string => {
  if (request.method === "DELETE") return "DELETE"
  if (request.body._tag !== "Uint8Array") return ""
  const message: unknown = JSON.parse(new TextDecoder().decode(request.body.body))
  const method: unknown = typeof message === "object" && message !== null ? Reflect.get(message, "method") : undefined
  return typeof method === "string" ? method : ""
}

/** Replays the recording in order, and refuses a request that is out of order. */
const replay = (seen: Seen[], exchanges: typeof recording.exchanges, prefix = "") =>
  HttpClient.make((request) =>
    Effect.sync(() => {
      const method = methodOf(request)
      seen.push({ method, headers: request.headers })
      if (method === "DELETE") return HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))
      const next = exchanges[seen.filter((entry) => entry.method !== "DELETE").length - 1]
      if (next?.method !== method) {
        return HttpClientResponse.fromWeb(request, new Response("unexpected", { status: 400 }))
      }
      return HttpClientResponse.fromWeb(
        request,
        new Response(next.status === 202 ? null : prefix + next.body, { status: next.status, headers: next.headers })
      )
    })
  )

const token = Redacted.make("access-invented")

describe("MCP over Streamable HTTP (recorded exchanges)", () => {
  it.effect("initializes at the pinned version, lists tools from SSE and calls one, then ends the session", () =>
    Effect.gen(function* () {
      const seen: Seen[] = []
      const products = yield* Effect.scoped(
        Effect.gen(function* () {
          const session = yield* openMcpSession(replay(seen, recording.exchanges), SILPO_MCP_URL, token)
          const listed = yield* session.listTools
          assert.deepStrictEqual(
            listed.map((tool) => tool.name),
            ["PLACEHOLDER_search_products"]
          )
          return yield* makeTools(session, new Set(["searchProducts"])).searchProducts("сметана", 5)
        })
      )
      assert.deepStrictEqual(
        products.map((product) => product.title),
        ["Сметана 20%"]
      )
      assert.deepStrictEqual(
        seen.map((entry) => entry.method),
        ["initialize", "notifications/initialized", "tools/list", "tools/call", "DELETE"]
      )
      assert.isUndefined(seen[0]?.headers["mcp-protocol-version"])
      for (const entry of seen.slice(1)) {
        assert.strictEqual(entry.headers["mcp-protocol-version"], "2026-07-28")
        assert.strictEqual(entry.headers["mcp-session-id"], "session-invented-1")
        assert.strictEqual(entry.headers["authorization"], "Bearer access-invented")
      }
    })
  )

  it.effect("refuses a server that answers with another protocol version", () =>
    Effect.gen(function* () {
      const [initialize, ...rest] = recording.exchanges
      assert.isDefined(initialize)
      const older = { ...initialize, body: initialize.body.replace("2026-07-28", "2025-06-18") }
      const error = yield* Effect.flip(
        Effect.scoped(openMcpSession(replay([], [older, ...rest]), SILPO_MCP_URL, token))
      )
      assert.strictEqual(error._tag, "SilpoUnavailable")
      assert.strictEqual(error._tag === "SilpoUnavailable" ? error.reason : "", "ProtocolVersion")
    })
  )

  it.effect("stops reading a response larger than the limit", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        Effect.scoped(
          openMcpSession(replay([], recording.exchanges, " ".repeat(3 * 1024 * 1024)), SILPO_MCP_URL, token)
        )
      )
      assert.strictEqual(error._tag === "SilpoUnavailable" ? error.reason : error._tag, "ResponseTooLarge")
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
})
