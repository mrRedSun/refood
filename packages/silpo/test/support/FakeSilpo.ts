import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { SILPO_MCP_URL } from "../../src/index.ts"

// An invented Silpo: protected resource metadata, an authorization server and the MCP endpoint,
// served from memory through a fake HttpClient. Nothing here is real Silpo data.

export const ISSUER = "https://auth.silpo.example"

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures", name), "utf8"))

/** The invented `tools/list` answer, as a fresh copy each time. */
export const fixtureTools = (): unknown[] => {
  const tools: unknown = Reflect.get(record(fixture("tools-list.json")), "tools")
  return Array.isArray(tools) ? tools.map((tool: unknown) => tool) : []
}

export interface FakeSilpoState {
  /** What the authorization server was asked, in order: `token:<grant>`, `register`, `revoke`. */
  readonly calls: string[]
  /** Each refresh token is good for one use, as in strict rotation. */
  liveRefreshTokens: Set<string>
  liveAccessTokens: Set<string>
  /** Lifetime of issued access tokens, in seconds. */
  expiresIn: number
  tokenMode: "ok" | "invalidGrant" | "slow" | "hang"
  cimd: boolean
  issParameter: boolean
  cart: Map<string, number>
  tools: unknown[]
  /** Cart writes Silpo received, in order. */
  writes: { tool: string; productId: string; quantity?: number }[]
  /** A write for this product fails with `isError` and changes nothing. */
  rejectWriteFor: Set<string>
  /** A write for this product happens, then the answer is lost (HTTP 502). */
  loseAnswerFor: Set<string>
  /** Answer `tools/call` as an SSE stream. */
  sse: boolean
  /**
   * The MCP revisions the fake speaks: 2026-07-28 statelessly (`modern`), 2025-11-25 with a
   * session (`legacy`), or both on one endpoint (`dual`). Each era refuses the other's requests as
   * its specification says.
   */
  era: "modern" | "legacy" | "dual"
  /** MCP requests by method, in order. */
  mcpRequests: string[]
  /** The headers of each MCP request, in the same order. */
  mcpHeaders: Readonly<Record<string, string>>[]
}

export const makeState = (overrides: Partial<FakeSilpoState> = {}): FakeSilpoState => ({
  calls: [],
  liveRefreshTokens: new Set(),
  liveAccessTokens: new Set(),
  expiresIn: 3600,
  tokenMode: "ok",
  cimd: false,
  issParameter: true,
  cart: new Map(),
  tools: fixtureTools(),
  writes: [],
  rejectWriteFor: new Set(),
  loseAnswerFor: new Set(),
  sse: false,
  era: "modern",
  mcpRequests: [],
  mcpHeaders: [],
  ...overrides
})

const json = (request: HttpClientRequest.HttpClientRequest, status: number, body: unknown, headers = {}) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
  )

const bodyText = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {}

/** How many times the authorization server was asked `what`. */
export const count = (state: FakeSilpoState, what: string): number => state.calls.filter((call) => call === what).length

/** Issues a new access and refresh token pair, numbered by the code and refresh grants so far. */
const issue = (state: FakeSilpoState) => {
  const serial = String(state.calls.filter((call) => call.startsWith("token:")).length)
  const access = `access-${serial}`
  const refresh = `refresh-${serial}`
  state.liveAccessTokens.add(access)
  state.liveRefreshTokens.add(refresh)
  return { access_token: access, token_type: "Bearer", expires_in: state.expiresIn, refresh_token: refresh }
}

const token = (
  state: FakeSilpoState,
  request: HttpClientRequest.HttpClientRequest
): Effect.Effect<HttpClientResponse.HttpClientResponse> => {
  const form = new URLSearchParams(bodyText(request))
  const grant = form.get("grant_type") ?? ""
  state.calls.push(`token:${grant}`)
  if (grant === "authorization_code") return Effect.succeed(json(request, 200, issue(state)))
  if (state.tokenMode === "hang") return Effect.never
  const answer = Effect.sync(() =>
    state.tokenMode === "invalidGrant" || !state.liveRefreshTokens.delete(form.get("refresh_token") ?? "")
      ? json(request, 400, { error: "invalid_grant" })
      : json(request, 200, issue(state))
  )
  return state.tokenMode === "slow" ? Effect.andThen(Effect.sleep("1 second"), answer) : answer
}

const result = (id: unknown, value: unknown) => ({ jsonrpc: "2.0", id, result: value })

const cartItems = (state: FakeSilpoState) => ({
  items: [...state.cart].map(([productId, quantity]) => ({ productId, quantity }))
})

type ToolAnswer = { readonly write: true } | { readonly write: false; readonly answer: unknown }

const callTool = (state: FakeSilpoState, name: string, args: Record<string, unknown>): ToolAnswer => {
  const productId = typeof args["productId"] === "string" ? args["productId"] : ""
  const quantity = typeof args["quantity"] === "number" ? args["quantity"] : 0
  const structured = (value: unknown): ToolAnswer => ({
    write: false,
    answer: { content: [], structuredContent: value }
  })
  switch (name) {
    case "PLACEHOLDER_search_products":
      return structured({
        products: [{ id: "p-beet", title: "Буряк столовий", price: 18.5, unit: "kg", inStock: true }]
      })
    case "PLACEHOLDER_get_product":
      return {
        write: false,
        answer: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                product: { id: productId, title: "Сметана 15%", price: 42, unit: "pcs", inStock: false }
              })
            }
          ]
        }
      }
    case "PLACEHOLDER_get_cart":
      return structured(cartItems(state))
    case "PLACEHOLDER_add_cart_item":
    case "PLACEHOLDER_update_cart_item":
    case "PLACEHOLDER_remove_cart_item": {
      state.writes.push(
        name === "PLACEHOLDER_remove_cart_item" ? { tool: name, productId } : { tool: name, productId, quantity }
      )
      if (state.rejectWriteFor.has(productId)) return { write: false, answer: { content: [], isError: true } }
      if (name === "PLACEHOLDER_remove_cart_item") state.cart.delete(productId)
      else state.cart.set(productId, quantity)
      return { write: true }
    }
    default:
      return { write: false, answer: { content: [{ type: "text", text: "unknown tool" }], isError: true } }
  }
}

const MODERN = "2026-07-28"
const LEGACY = "2025-11-25"
const SESSION_ID = "session-1"

const rpcError = (
  request: HttpClientRequest.HttpClientRequest,
  status: number,
  id: unknown,
  code: number,
  data?: unknown
) =>
  json(request, status, {
    jsonrpc: "2.0",
    id,
    error: { code, message: "refused", ...(data === undefined ? {} : { data }) }
  })

/** A header value as sent, Base64 sentinel decoded. */
const headerValue = (value: string | undefined): string | undefined => {
  const encoded = value === undefined ? undefined : /^=\?base64\?(.*)\?=$/s.exec(value)?.[1]
  return encoded === undefined ? value : Buffer.from(encoded, "base64").toString("utf8")
}

const supported = (state: FakeSilpoState): string[] => (state.era === "dual" ? [MODERN, LEGACY] : [MODERN])

/** The answer to an MCP method both eras serve. `modern` adds what 2026-07-28 results carry. */
const serve = (
  state: FakeSilpoState,
  request: HttpClientRequest.HttpClientRequest,
  method: string,
  id: unknown,
  params: Record<string, unknown>,
  modern: boolean
) => {
  switch (method) {
    case "tools/list":
      return json(
        request,
        200,
        result(
          id,
          modern
            ? { resultType: "complete", ttlMs: 0, cacheScope: "private", tools: state.tools }
            : { tools: state.tools }
        )
      )
    case "tools/call": {
      const name = typeof params["name"] === "string" ? params["name"] : ""
      const args = record(params["arguments"])
      const outcome = callTool(state, name, args)
      if (outcome.write) {
        const productId = typeof args["productId"] === "string" ? args["productId"] : ""
        if (state.loseAnswerFor.has(productId)) return json(request, 502, {})
        return json(request, 200, result(id, { content: [{ type: "text", text: "ok" }] }))
      }
      // A 2026-07-28 tools/call result here omits `resultType`, which a client reads as complete.
      const answer = outcome.answer
      if (state.sse) {
        const stream =
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", method: "notifications/progress", params: {} })}\n\n` +
          `event: message\ndata: ${JSON.stringify(result(id, answer))}\n\n`
        return HttpClientResponse.fromWeb(
          request,
          new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } })
        )
      }
      return json(request, 200, result(id, answer))
    }
    default:
      return rpcError(request, modern ? 404 : 200, id, -32601)
  }
}

/** A 2026-07-28 request: every header checked against the body, as a 2026-07-28 server must. */
const serveModern = (
  state: FakeSilpoState,
  request: HttpClientRequest.HttpClientRequest,
  method: string,
  id: unknown,
  params: Record<string, unknown>,
  version: unknown
) => {
  const headers = request.headers
  if (state.era === "legacy") {
    // What a 2025-11-25 server does with a request outside any session.
    return rpcError(request, 400, null, -32000)
  }
  if (headers["mcp-protocol-version"] !== version || headers["mcp-method"] !== method) {
    return rpcError(request, 400, id, -32020)
  }
  // Only 2026-07-28 is served statelessly; 2025-11-25 needs initialize.
  if (version !== MODERN) {
    return rpcError(request, 400, id, -32022, { supported: supported(state), requested: version })
  }
  const named = method === "tools/call" || method === "resources/read" || method === "prompts/get"
  if (named && headerValue(headers["mcp-name"]) !== params["name"]) return rpcError(request, 400, id, -32020)
  if (method === "server/discover") {
    return json(
      request,
      200,
      result(id, {
        resultType: "complete",
        supportedVersions: supported(state),
        capabilities: { tools: {} },
        _meta: { "io.modelcontextprotocol/serverInfo": { name: "fake", version: "0.0.0" } }
      })
    )
  }
  return serve(state, request, method, id, params, true)
}

/** A 2025-11-25 request: `initialize` opens the one session, which every later request names. */
const serveLegacy = (
  state: FakeSilpoState,
  request: HttpClientRequest.HttpClientRequest,
  method: string,
  id: unknown,
  params: Record<string, unknown>
) => {
  if (state.era === "modern") return rpcError(request, 400, id ?? null, -32020)
  if (method === "initialize") {
    return json(
      request,
      200,
      result(id, { protocolVersion: LEGACY, capabilities: { tools: {} }, serverInfo: { name: "fake" } }),
      { "mcp-session-id": SESSION_ID }
    )
  }
  const headers = request.headers
  if (headers["mcp-session-id"] !== SESSION_ID || headers["mcp-protocol-version"] !== LEGACY) {
    return HttpClientResponse.fromWeb(request, new Response("Bad Request", { status: 400 }))
  }
  if (method === "notifications/initialized") {
    return HttpClientResponse.fromWeb(request, new Response(null, { status: 202 }))
  }
  return serve(state, request, method, id, params, false)
}

const mcp = (state: FakeSilpoState, request: HttpClientRequest.HttpClientRequest) => {
  const authorization = request.headers["authorization"] ?? ""
  if (!state.liveAccessTokens.has(authorization.replace(/^Bearer /, ""))) {
    return json(request, 401, { error: "invalid_token" })
  }
  if (request.method === "DELETE") {
    return HttpClientResponse.fromWeb(request, new Response(null, { status: state.era === "modern" ? 405 : 200 }))
  }
  const message = record(JSON.parse(bodyText(request)))
  const method = typeof message["method"] === "string" ? message["method"] : ""
  state.mcpRequests.push(method)
  state.mcpHeaders.push(request.headers)
  const params = record(message["params"])
  const version = record(params["_meta"])["io.modelcontextprotocol/protocolVersion"]
  return version === undefined
    ? serveLegacy(state, request, method, message["id"], params)
    : serveModern(state, request, method, message["id"], params, version)
}

/** A fake HttpClient that serves the invented Silpo from `state`. */
export const fakeSilpoHttp = (state: FakeSilpoState): Layer.Layer<HttpClient.HttpClient> =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.gen(function* () {
        const href = url.origin + url.pathname
        if (href === SILPO_MCP_URL) return mcp(state, request)
        switch (href) {
          case "https://mcp.silpo.ua/.well-known/oauth-protected-resource/mcp":
            return json(request, 200, { resource: SILPO_MCP_URL, authorization_servers: [ISSUER] })
          case `${ISSUER}/.well-known/oauth-authorization-server`:
            return json(request, 200, {
              issuer: ISSUER,
              authorization_endpoint: `${ISSUER}/authorize`,
              token_endpoint: `${ISSUER}/token`,
              registration_endpoint: `${ISSUER}/register`,
              revocation_endpoint: `${ISSUER}/revoke`,
              code_challenge_methods_supported: ["S256"],
              client_id_metadata_document_supported: state.cimd,
              authorization_response_iss_parameter_supported: state.issParameter
            })
          case `${ISSUER}/register`:
            state.calls.push("register")
            return json(request, 201, { client_id: "client-refood-1", token_endpoint_auth_method: "none" })
          case `${ISSUER}/token`:
            return yield* token(state, request)
          case `${ISSUER}/revoke`:
            state.calls.push("revoke")
            return json(request, 200, {})
          default:
            return json(request, 404, {})
        }
      })
    )
  )
