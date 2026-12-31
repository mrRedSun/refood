import { readFileSync } from "node:fs"
import { join } from "node:path"
import { Effect, Layer } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { SILPO_MCP_URL } from "../../src/index.ts"

// An invented Silpo: protected resource metadata, an authorization server and the MCP endpoint,
// served from memory through a fake HttpClient. Nothing here is real Silpo user data.

export const ISSUER = "https://auth.silpo.example"

export const CART_ID = "00000000-0000-4000-8000-00000000c001"
export const COMPANY_ID = "00000000-0000-4000-8000-00000000c010"
export const BRANCH_ID = "00000000-0000-4000-8000-00000000b001"
export const TIMESLOT_START = "2026-12-31T10:00:00Z"
export const TIMESLOT_END = "2026-12-31T12:00:00Z"

export const PRODUCT_BEET = "00000000-0000-4000-8000-00000000p001".replace("p", "1")
export const PRODUCT_MILK = "00000000-0000-4000-8000-000000001002"
export const PRODUCT_BREAD = "00000000-0000-4000-8000-000000001003"
export const PRODUCT_DILL = "00000000-0000-4000-8000-000000001004"
export const PRODUCT_SOUR_CREAM = "00000000-0000-4000-8000-000000001005"
export const PRODUCT_GHOST = "00000000-0000-4000-8000-000000001099"

const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dirname, "..", "fixtures", name), "utf8"))

/** The reviewed `tools/list` fixture (plus synthetic excluded tools), as a fresh copy each time. */
export const fixtureTools = (): unknown[] => {
  const tools: unknown = Reflect.get(record(fixture("tools-list.json")), "tools")
  return Array.isArray(tools) ? tools.map((tool: unknown) => tool) : []
}

export interface FakeCartLine {
  readonly id: string
  readonly productId: string
  readonly companyId: string
  readonly branchId: string
  quantity: number
  comment: string | null
}

export interface FakeWrite {
  readonly tool: string
  readonly products: readonly Record<string, unknown>[]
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
  /** Whether `silpo_get_my_shopping_cart` reports an active cart. */
  cartExists: boolean
  deliveryType: string
  timeslotStart: string | null
  timeslotEnd: string | null
  branchId: string | null
  /** Lines in the fake cart, keyed by `productId`. */
  cartLines: Map<string, FakeCartLine>
  /** Monotonic ids allocated for newly added lines. */
  readonly allocatedLineIds: string[]
  /** Whether `silpo_get_product_details` reports `hasOfferAtBranch: true`. */
  hasOfferAtBranch: boolean
  tools: unknown[]
  /** Cart writes Silpo received, in order. */
  writes: FakeWrite[]
  /** Recorded `silpo_find_products_batch` arguments, in order. */
  searchCalls: Record<string, unknown>[]
  /** Recorded `silpo_get_product_details` arguments, in order. */
  detailsCalls: Record<string, unknown>[]
  /** A write batch touching any of these productIds or line ids fails with `isError` and changes nothing. */
  rejectWriteFor: Set<string>
  /** A write batch touching any of these productIds or line ids applies, then loses the HTTP response (502). */
  loseAnswerFor: Set<string>
  /** Adding any of these productIds returns `success: true` but silently drops it (real Silpo behavior). */
  silentlyDropFor: Set<string>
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

export const lineIdOf = (serial: number): string => `00000000-0000-4000-8000-${String(serial).padStart(12, "0")}`

export const makeCartLines = (
  entries: Readonly<Record<string, number | { readonly quantity: number; readonly comment?: string | null }>>
): Map<string, FakeCartLine> => {
  const lines = new Map<string, FakeCartLine>()
  let serial = 1
  for (const [productId, value] of Object.entries(entries)) {
    const quantity = typeof value === "number" ? value : value.quantity
    const comment = typeof value === "number" ? null : (value.comment ?? null)
    lines.set(productId, {
      id: lineIdOf(serial++),
      productId,
      companyId: COMPANY_ID,
      branchId: BRANCH_ID,
      quantity,
      comment
    })
  }
  return lines
}

export const cartQuantities = (state: FakeSilpoState): Record<string, number> =>
  Object.fromEntries([...state.cartLines.values()].map((line) => [line.productId, line.quantity]))

export const makeState = (overrides: Partial<FakeSilpoState> = {}): FakeSilpoState => {
  const cartLines = overrides.cartLines ?? new Map<string, FakeCartLine>()
  return {
    calls: [],
    liveRefreshTokens: new Set(),
    liveAccessTokens: new Set(),
    expiresIn: 3600,
    tokenMode: "ok",
    cimd: false,
    issParameter: true,
    cartExists: true,
    deliveryType: "DeliveryHome",
    timeslotStart: TIMESLOT_START,
    timeslotEnd: TIMESLOT_END,
    branchId: BRANCH_ID,
    cartLines,
    allocatedLineIds: [],
    hasOfferAtBranch: true,
    tools: fixtureTools(),
    writes: [],
    searchCalls: [],
    detailsCalls: [],
    rejectWriteFor: new Set(),
    loseAnswerFor: new Set(),
    silentlyDropFor: new Set(),
    sse: false,
    era: "modern",
    mcpRequests: [],
    mcpHeaders: [],
    ...overrides
  }
}

const json = (request: HttpClientRequest.HttpClientRequest, status: number, body: unknown, headers = {}) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } })
  )

const bodyText = (request: HttpClientRequest.HttpClientRequest): string =>
  request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""

const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value)) : {}

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.map((item) => record(item)) : []

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback)

const num = (value: unknown, fallback = 0): number => (typeof value === "number" ? value : fallback)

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

const findLineById = (state: FakeSilpoState, lineId: string): FakeCartLine | undefined =>
  [...state.cartLines.values()].find((line) => line.id === lineId)

const cartPayload = (state: FakeSilpoState) => ({
  success: true,
  cart: {
    deliveryType: state.deliveryType,
    timeslot:
      state.timeslotStart === null || state.timeslotEnd === null
        ? null
        : { start: state.timeslotStart, end: state.timeslotEnd },
    shipments:
      state.branchId === null
        ? []
        : [
            {
              branchId: state.branchId,
              products: [...state.cartLines.values()].map((line) => ({
                id: line.id,
                productId: line.productId,
                companyId: line.companyId,
                branchId: line.branchId,
                quantity: line.quantity,
                comment: line.comment
              }))
            }
          ],
    calculation: { total: 100, totalAfterDiscounts: 95 }
  },
  loyalty: { bonusAvailable: 50, bonusTotal: 120, bonusRequested: null, isEnabled: true },
  checkoutWebLink: "https://silpo.ua/checkout/example"
})

type ToolAnswer = { readonly lost: true } | { readonly lost: false; readonly answer: unknown }

const callTool = (state: FakeSilpoState, name: string, args: Record<string, unknown>): ToolAnswer => {
  const structured = (value: unknown): ToolAnswer => ({
    lost: false,
    answer: { content: [], structuredContent: value }
  })

  switch (name) {
    case "silpo_get_my_shopping_cart":
      return structured(
        state.cartExists
          ? { success: true, shoppingCartId: CART_ID, exists: true }
          : { success: true, shoppingCartId: null, exists: false }
      )

    case "silpo_get_shopping_cart_by_id":
      return structured(cartPayload(state))

    case "silpo_find_products_batch": {
      state.searchCalls.push(args)
      const queries = Array.isArray(args["products"]) ? args["products"].map((item) => String(item)) : []
      return structured({
        success: true,
        summary: `Found products for ${String(queries.length)} queries`,
        queries: queries.map((query) => ({
          query,
          totalFound: 1,
          products: [
            {
              id: PRODUCT_BEET,
              name: "Буряк столовий",
              slug: "buriak-stolovyi-1001",
              price: 24.5,
              displayPrice: 2.45,
              oldPrice: null,
              stock: 15,
              available: true,
              image: "https://images.silpo.example/beet.jpg",
              weighted: true,
              step: 0.35,
              displayRatio: "100г",
              specialPrices: null,
              companyId: COMPANY_ID,
              branchId: BRANCH_ID,
              externalProductId: 1001
            }
          ]
        })),
        meta: { totalQueries: queries.length, totalProducts: queries.length, droppedCount: 0 }
      })
    }

    case "silpo_get_product_details": {
      state.detailsCalls.push(args)
      const slug = typeof args["slug"] === "string" ? args["slug"] : ""
      return {
        lost: false,
        answer: {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                success: true,
                product: {
                  id: PRODUCT_SOUR_CREAM,
                  name: "Сметана 15%",
                  slug,
                  price: 42,
                  displayPrice: 42,
                  oldPrice: 48,
                  stock: state.hasOfferAtBranch ? 8 : 5,
                  available: state.hasOfferAtBranch,
                  image: "https://images.silpo.example/sour-cream.jpg",
                  weighted: false,
                  step: 1,
                  displayRatio: "350г",
                  specialPrices: null,
                  companyId: COMPANY_ID,
                  branchId: BRANCH_ID,
                  externalProductId: 2002,
                  hasOfferAtBranch: state.hasOfferAtBranch,
                  ratio: "шт",
                  url: `https://silpo.ua/product/${slug}`,
                  images: ["https://images.silpo.example/sour-cream.jpg"],
                  attributes: { Жирність: "15%", Вага: 350 }
                }
              })
            }
          ]
        }
      }
    }

    case "silpo_add_cart_products": {
      const items = records(args["products"])
      state.writes.push({ tool: name, products: items })
      const ids = items.map((item) => str(item["productId"]))
      if (ids.some((id) => state.rejectWriteFor.has(id) || state.cartLines.has(id))) {
        return { lost: false, answer: { content: [], isError: true } }
      }
      for (const item of items) {
        const productId = str(item["productId"])
        if (state.silentlyDropFor.has(productId)) continue
        const nextId = lineIdOf(state.cartLines.size + state.allocatedLineIds.length + 10)
        state.allocatedLineIds.push(nextId)
        state.cartLines.set(productId, {
          id: nextId,
          productId,
          companyId: str(item["companyId"], COMPANY_ID),
          branchId: str(item["branchId"], BRANCH_ID),
          quantity: num(item["quantity"]),
          comment: typeof item["comment"] === "string" ? item["comment"] : null
        })
      }
      if (ids.some((id) => state.loseAnswerFor.has(id))) return { lost: true }
      return structured({
        success: true,
        summary: "Added",
        products: items.map((item) => ({
          productId: str(item["productId"]),
          quantity: num(item["quantity"])
        }))
      })
    }

    case "silpo_update_cart_products": {
      const items = records(args["products"])
      state.writes.push({ tool: name, products: items })
      const touched = items.map((item) => {
        const lineId = str(item["id"])
        return { lineId, productId: findLineById(state, lineId)?.productId ?? "" }
      })
      if (
        touched.some(({ lineId, productId }) => state.rejectWriteFor.has(lineId) || state.rejectWriteFor.has(productId))
      ) {
        return { lost: false, answer: { content: [], isError: true } }
      }
      for (const item of items) {
        const line = findLineById(state, str(item["id"]))
        if (line === undefined) continue
        line.quantity = num(item["quantity"])
        // Mirrors real Silpo behavior: omitting comment erases it.
        line.comment = typeof item["comment"] === "string" ? item["comment"] : null
      }
      if (
        touched.some(({ lineId, productId }) => state.loseAnswerFor.has(lineId) || state.loseAnswerFor.has(productId))
      ) {
        return { lost: true }
      }
      return structured({
        success: true,
        summary: "Updated",
        products: items.map((item) => ({ id: str(item["id"]), quantity: num(item["quantity"]) }))
      })
    }

    case "silpo_remove_cart_products": {
      const items = records(args["products"])
      state.writes.push({ tool: name, products: items })
      const touched = items.map((item) => {
        const lineId = str(item["id"])
        return { lineId, productId: findLineById(state, lineId)?.productId ?? "" }
      })
      if (
        touched.some(({ lineId, productId }) => state.rejectWriteFor.has(lineId) || state.rejectWriteFor.has(productId))
      ) {
        return { lost: false, answer: { content: [], isError: true } }
      }
      for (const { productId } of touched) {
        if (productId !== "") state.cartLines.delete(productId)
      }
      if (
        touched.some(({ lineId, productId }) => state.loseAnswerFor.has(lineId) || state.loseAnswerFor.has(productId))
      ) {
        return { lost: true }
      }
      return structured({
        success: true,
        summary: "Removed",
        products: items.map((item) => ({ id: str(item["id"]) }))
      })
    }

    default:
      return { lost: false, answer: { content: [{ type: "text", text: "unknown tool" }], isError: true } }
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
      if (outcome.lost) return json(request, 502, {})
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
