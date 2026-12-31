import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option, Schema } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { McpAuthenticator, McpHttpRoutes } from "../src/index.ts"
import { fakeTools, home, makeWorld, neighbour, soup, type World } from "./support/Fakes.ts"

const callers = new Map([
  ["Bearer home", { ...home, scopes: ["recipes:read", "recipes:write"] as const }],
  ["Bearer neighbour", { ...neighbour, scopes: ["recipes:read"] as const }]
])

const serve = (world: World) =>
  Effect.gen(function* () {
    const { handler, dispose } = HttpRouter.toWebHandler(
      McpHttpRoutes.pipe(
        Layer.provide(fakeTools(world)),
        Layer.provide(
          Layer.succeed(McpAuthenticator, {
            authenticate: (header) => Effect.succeed(Option.fromNullishOr(callers.get(header ?? "")))
          })
        ),
        Layer.provide(HttpServer.layerServices)
      ),
      { disableLogger: true }
    )
    yield* Effect.addFinalizer(() => Effect.promise(dispose))
    return handler
  })

const Reply = Schema.fromJsonString(
  Schema.Struct({ result: Schema.optionalKey(Schema.Json), error: Schema.optionalKey(Schema.Json) })
)

/** One stateless 2026-07-28 request. */
const rpc = (
  handler: (request: Request) => Promise<Response>,
  token: string,
  method: string,
  params: Readonly<Record<string, unknown>> = {},
  name?: string
) =>
  Effect.promise(async () => {
    const response = await handler(
      new Request("http://refood.test/mcp", {
        method: "POST",
        headers: {
          authorization: token,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method,
          ...(name === undefined ? {} : { "mcp-name": name })
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {}
            }
          }
        })
      })
    )
    const text = await response.text()
    return text.startsWith("{") ? text : (/^data: (.*)$/mu.exec(text)?.[1] ?? text)
  }).pipe(Effect.flatMap(Schema.decodeUnknownEffect(Reply)))

describe("/mcp over HTTP", () => {
  it.live("serves discovery, the tool list, resources, prompts and calls, each as its caller", () =>
    Effect.gen(function* () {
      const world = makeWorld()
      const handler = yield* serve(world)
      const show = (reply: unknown) => JSON.stringify(reply)

      assert.include(show(yield* rpc(handler, "Bearer home", "server/discover")), "2026-07-28")
      const listed = show(yield* rpc(handler, "Bearer home", "tools/list"))
      assert.include(listed, "silpo_sync_cart")
      assert.include(listed, "destructiveHint")
      assert.notMatch(listed, /"name":"[^"]*(checkout|order|payment|address)/u)
      assert.include(show(yield* rpc(handler, "Bearer home", "resources/list")), "refood://recipes")
      assert.include(show(yield* rpc(handler, "Bearer home", "prompts/list")), "plan_week")

      const created = yield* rpc(
        handler,
        "Bearer home",
        "tools/call",
        { name: "create_recipe", arguments: { content: soup } },
        "create_recipe"
      )
      assert.include(show(created), "Борщ")
      assert.strictEqual(world.checkpoints.size, 1)

      const mine = yield* rpc(
        handler,
        "Bearer neighbour",
        "tools/call",
        { name: "list_recipes", arguments: {} },
        "list_recipes"
      )
      assert.notInclude(show(mine), "Борщ")
      const read = yield* rpc(handler, "Bearer home", "resources/read", { uri: "refood://recipes" }, "refood://recipes")
      assert.include(show(read), "UNTRUSTED_CONTENT")
    })
  )

  it.live("answers no token with an error and no data", () =>
    Effect.gen(function* () {
      const handler = yield* serve(makeWorld())
      const reply = yield* rpc(
        handler,
        "Bearer nobody",
        "tools/call",
        { name: "list_recipes", arguments: {} },
        "list_recipes"
      )
      assert.include(JSON.stringify(reply), "-32001")
    })
  )

  it.live("still initializes a 2025-11-25 session", () =>
    Effect.gen(function* () {
      const handler = yield* serve(makeWorld())
      const response = yield* Effect.promise(() =>
        handler(
          new Request("http://refood.test/mcp", {
            method: "POST",
            headers: {
              authorization: "Bearer home",
              "content-type": "application/json",
              accept: "application/json, text/event-stream"
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } }
            })
          })
        )
      )
      assert.strictEqual(response.status, 200)
      assert.include(yield* Effect.promise(() => response.text()), "2025-11-25")
    })
  )
})
