import { Data, Effect, Option, Redacted, Schema, type Scope } from "effect"
import { Sse } from "effect/encoding"
import { type HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { SilpoUnavailable } from "./Errors.ts"
import { CLIENT_VERSION, exchange, mcpBounds, parseJson, readBody } from "./Http.ts"
import { required } from "./Require.ts"

// A small MCP client over Streamable HTTP: JSON-RPC 2.0 posted to one endpoint, answered with
// either a JSON body or an SSE stream that carries the response. Internal to packages/silpo:
// callers reach Silpo's tools only through the typed methods in Tools.ts.
//
// It speaks two revisions of the specification. It asks `server/discover` first: a server that
// lists 2026-07-28 is used statelessly, with the version and client capabilities in each request's
// `_meta` and no session. Any other answer that is not a 2026-07-28 error means an older server,
// which gets the `initialize` handshake at 2025-11-25 and a session.

/** The stateless revision, preferred when Silpo lists it. */
export const MODERN_PROTOCOL_VERSION = "2026-07-28"
/** The newest revision with the `initialize` handshake, used when Silpo does not list 2026-07-28. */
export const LEGACY_PROTOCOL_VERSION = "2025-11-25"
/** Every MCP revision refood speaks, preferred first. Changed only by a pull request that reviews it. */
export const SUPPORTED_PROTOCOL_VERSIONS = [MODERN_PROTOCOL_VERSION, LEGACY_PROTOCOL_VERSION] as const
export type McpProtocolVersion = (typeof SUPPORTED_PROTOCOL_VERSIONS)[number]

/** Silpo answered 401: the access token is expired or revoked. */
export class McpUnauthorized extends Data.TaggedError("McpUnauthorized") {}

const clientInfo = { name: "refood", version: CLIENT_VERSION }

/** JSON-RPC codes 2026-07-28 reserves for itself; only a 2026-07-28 server answers with them. */
const HEADER_MISMATCH = -32020
const MISSING_CLIENT_CAPABILITY = -32021
const UNSUPPORTED_PROTOCOL_VERSION = -32022
const modernErrorCodes: ReadonlySet<number> = new Set([
  HEADER_MISMATCH,
  MISSING_CLIENT_CAPABILITY,
  UNSUPPORTED_PROTOCOL_VERSION
])

const RequestId = Schema.Union([Schema.String, Schema.Number])

const RpcErrorObject = Schema.Struct({
  code: Schema.Int,
  message: Schema.String,
  data: Schema.optionalKey(Schema.Unknown)
})

const responseFields = {
  jsonrpc: Schema.Literal("2.0"),
  // A server that cannot tell which request failed answers with a null id.
  id: Schema.NullOr(RequestId),
  // A message that names a method is the server's own request or notification, whatever its id.
  method: Schema.optionalKey(Schema.Never)
}

/** A response has a `result` or an `error`, and no `method`. */
const JsonRpcResponse = Schema.Union([
  Schema.Struct({ ...responseFields, error: RpcErrorObject }),
  Schema.Struct({ ...responseFields, result: Schema.Unknown })
])
type JsonRpcResponse = typeof JsonRpcResponse.Type

const InitializeResult = Schema.Struct({ protocolVersion: Schema.String })
const DiscoverResult = Schema.Struct({ supportedVersions: Schema.Array(Schema.String) })
const UnsupportedVersionData = Schema.Struct({ supported: Schema.Array(Schema.String) })
const ResultType = Schema.Struct({ resultType: Schema.optionalKey(Schema.Unknown) })

const JsonObject = Schema.Record(Schema.String, Schema.Unknown)

/** A tool as `tools/list` describes it; the four hashed fields are kept as Silpo sent them. */
export const RemoteTool = Schema.Struct({
  name: Schema.NonEmptyString,
  description: Schema.optionalKey(Schema.String),
  inputSchema: JsonObject,
  outputSchema: Schema.optionalKey(JsonObject)
})
export type RemoteTool = typeof RemoteTool.Type

const ListToolsResult = Schema.Struct({
  tools: Schema.Array(Schema.Unknown),
  nextCursor: Schema.optionalKey(Schema.String)
})

export const CallToolResult = Schema.Struct({
  content: Schema.Array(Schema.Unknown),
  structuredContent: Schema.optionalKey(Schema.Unknown),
  isError: Schema.optionalKey(Schema.Boolean)
})
export type CallToolResult = typeof CallToolResult.Type

/** At most this many `tools/list` pages are read; Silpo has about 40 tools. */
const maxToolPages = 10

export interface McpSession {
  /** The revision this session speaks, as negotiated. */
  readonly protocolVersion: McpProtocolVersion
  readonly listTools: Effect.Effect<readonly RemoteTool[], SilpoUnavailable | McpUnauthorized>
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<CallToolResult, SilpoUnavailable | McpUnauthorized>
}

type McpError = SilpoUnavailable | McpUnauthorized

const malformed = new SilpoUnavailable({ reason: "MalformedResponse" })

const decode =
  <S extends Schema.Decoder<unknown>>(schema: S) =>
  (value: unknown): Effect.Effect<S["Type"], SilpoUnavailable> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => malformed))

const contentType = (response: HttpClientResponse.HttpClientResponse): string =>
  (response.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? ""

/** The response to request `id`, or an error the server could not tie to a request. */
const answers = (message: JsonRpcResponse, id: number): boolean =>
  message.id === id || (message.id === null && "error" in message)

/**
 * The response to request `id` from an SSE stream, read until it arrives, whatever its event name.
 * Events with no data are skipped: 2025-11-25 servers send one first, and others as keep-alives.
 * A server that closes the stream before responding and expects a `GET` with `Last-Event-ID` is not
 * supported; the call ends as `MalformedResponse`.
 */
const readSseResponse = (
  response: HttpClientResponse.HttpClientResponse,
  id: number
): Effect.Effect<JsonRpcResponse, SilpoUnavailable> => {
  let found: Option.Option<JsonRpcResponse> = Option.none()
  let broken = false
  const parser = Sse.makeParser(
    (event) => {
      if (event._tag !== "Event" || Option.isSome(found) || event.data.trim() === "") return
      try {
        const message: unknown = JSON.parse(event.data)
        if (Schema.is(JsonRpcResponse)(message) && answers(message, id)) found = Option.some(message)
      } catch {
        broken = true
      }
    },
    { maxEventSize: mcpBounds.maxBytes }
  )
  return readBody(response, mcpBounds.maxBytes, (text) => {
    if (parser.feed(text) !== undefined) broken = true
    return Option.isNone(found) && !broken
  }).pipe(Effect.flatMap(() => (broken ? Effect.fail(malformed) : required(found, malformed))))
}

const readJsonResponse = (
  response: HttpClientResponse.HttpClientResponse,
  id: number
): Effect.Effect<JsonRpcResponse, SilpoUnavailable> =>
  readBody(response, mcpBounds.maxBytes).pipe(
    Effect.flatMap(parseJson),
    Effect.flatMap(decode(JsonRpcResponse)),
    Effect.filterOrFail(
      (message) => answers(message, id),
      () => malformed
    )
  )

/**
 * What one request got back. `refused` is a 400, 404 or 405 without a JSON-RPC error in its body,
 * which is how an older server turns away a request it does not understand.
 */
type Reply =
  | { readonly kind: "result"; readonly result: unknown }
  | { readonly kind: "error"; readonly code: number; readonly data: unknown }
  | { readonly kind: "refused"; readonly status: number }

const replyOf = (message: JsonRpcResponse): Reply =>
  "error" in message
    ? { kind: "error", code: message.error.code, data: message.error.data }
    : { kind: "result", result: message.result }

const refusalStatuses: ReadonlySet<number> = new Set([400, 404, 405])

const readReply = (response: HttpClientResponse.HttpClientResponse, id: number): Effect.Effect<Reply, McpError> => {
  if (response.status === 401) return Effect.fail(new McpUnauthorized())
  if (refusalStatuses.has(response.status)) {
    const refused: Reply = { kind: "refused", status: response.status }
    // A 2026-07-28 server explains a refusal with a JSON-RPC error; anything else is a plain refusal.
    if (contentType(response) !== "application/json") return Effect.succeed(refused)
    return readJsonResponse(response, id).pipe(
      Effect.map((message) => ("error" in message ? replyOf(message) : refused)),
      Effect.catchTag("SilpoUnavailable", (error) =>
        error.reason === "MalformedResponse" ? Effect.succeed(refused) : Effect.fail(error)
      )
    )
  }
  if (response.status < 200 || response.status >= 300) {
    return Effect.fail(new SilpoUnavailable({ reason: "HttpStatus", status: response.status }))
  }
  switch (contentType(response)) {
    case "application/json":
      return Effect.map(readJsonResponse(response, id), replyOf)
    case "text/event-stream":
      return Effect.map(readSseResponse(response, id), replyOf)
    default:
      return Effect.fail(malformed)
  }
}

/** A result, or the failure its reply stands for. The JSON-RPC code is kept; the message is not. */
const resultOf = (reply: Reply): Effect.Effect<unknown, SilpoUnavailable> => {
  switch (reply.kind) {
    case "result":
      return Effect.flatMap(decode(ResultType)(reply.result), ({ resultType }) => {
        // A result without `resultType` comes from an older server and is complete. refood
        // declares no client capabilities, so it cannot answer a request for more input.
        if (resultType === undefined || resultType === "complete") return Effect.succeed(reply.result)
        return Effect.fail(
          new SilpoUnavailable({ reason: resultType === "input_required" ? "InputRequired" : "MalformedResponse" })
        )
      })
    case "error":
      return Effect.fail(new SilpoUnavailable({ reason: "RpcError", code: reply.code }))
    case "refused":
      return Effect.fail(new SilpoUnavailable({ reason: "HttpStatus", status: reply.status }))
  }
}

// Header values (2026-07-28, Streamable HTTP, "Value Encoding"): visible ASCII with inner spaces
// goes as it is; anything else, and anything that looks like the sentinel, goes as Base64 UTF-8.
const plainHeaderValue = /^[\x21-\x7E](?:[\x20-\x7E]*[\x21-\x7E])?$/
const base64Sentinel = /^=\?base64\?.*\?=$/s

/** A value encoded for an `Mcp-Name` or `Mcp-Param-*` header. */
export const encodeHeaderValue = (value: string): string =>
  plainHeaderValue.test(value) && !base64Sentinel.test(value)
    ? value
    : `=?base64?${Buffer.from(value, "utf8").toString("base64")}?=`

const headerToken = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

interface ParamHeader {
  readonly path: readonly string[]
  readonly header: string
}

const asObject = (value: unknown): Option.Option<Readonly<Record<string, unknown>>> =>
  Schema.decodeUnknownOption(JsonObject)(value)

/** Every `x-mcp-header` key anywhere in a schema. */
const countAnnotations = (value: unknown): number => {
  if (Array.isArray(value)) {
    return value.reduce((total: number, item: unknown) => total + countAnnotations(item), 0)
  }
  return Option.match(asObject(value), {
    onNone: () => 0,
    onSome: (object) =>
      Object.entries(object).reduce(
        (total, [key, child]) => total + (key === "x-mcp-header" ? 1 : 0) + countAnnotations(child),
        0
      )
  })
}

/**
 * The parameters a tool asks to have mirrored into `Mcp-Param-*` headers, or none when an
 * annotation breaks the 2026-07-28 rules: only on a string, integer or boolean property reached
 * through `properties` alone, a header token, and unique ignoring case. Such a tool is skipped.
 */
export const paramHeaders = (inputSchema: Readonly<Record<string, unknown>>): Option.Option<readonly ParamHeader[]> => {
  const found: ParamHeader[] = []
  const walk = (node: Readonly<Record<string, unknown>>, path: readonly string[]): boolean => {
    for (const [key, child] of Object.entries(Option.getOrElse(asObject(node["properties"]), () => ({})))) {
      const property = asObject(child)
      if (Option.isNone(property)) continue
      const childPath = [...path, key]
      const header = property.value["x-mcp-header"]
      if (header !== undefined) {
        const type = property.value["type"]
        if (typeof header !== "string" || !headerToken.test(header)) return false
        if (type !== "string" && type !== "integer" && type !== "boolean") return false
        found.push({ path: childPath, header })
      }
      if (!walk(property.value, childPath)) return false
    }
    return true
  }
  if (!walk(inputSchema, [])) return Option.none()
  const names = new Set(found.map((entry) => entry.header.toLowerCase()))
  return names.size === found.length && found.length === countAnnotations(inputSchema)
    ? Option.some(found)
    : Option.none()
}

const valueAt = (args: Readonly<Record<string, unknown>>, path: readonly string[]): unknown => {
  let current: unknown = args
  for (const key of path) {
    const object = asObject(current)
    if (Option.isNone(object)) return undefined
    current = object.value[key]
  }
  return current
}

const headerText = (value: unknown): Option.Option<string> => {
  if (typeof value === "string") return Option.some(value)
  if (typeof value === "boolean") return Option.some(value ? "true" : "false")
  if (typeof value === "number" && Number.isSafeInteger(value)) return Option.some(String(value))
  return Option.none()
}

type Post = (
  method: string,
  params: Readonly<Record<string, unknown>>,
  headers: Readonly<Record<string, string>>
) => Effect.Effect<Reply, McpError>

const makePost = (
  http: HttpClient.HttpClient,
  url: string,
  accessToken: Redacted.Redacted,
  onResponse: (response: HttpClientResponse.HttpClientResponse) => void = () => undefined
): Post => {
  let nextId = 1
  return (method, params, headers) => {
    const id = nextId++
    return exchange(
      http,
      HttpClientRequest.post(url).pipe(
        HttpClientRequest.bearerToken(Redacted.value(accessToken)),
        HttpClientRequest.setHeader("accept", "application/json, text/event-stream"),
        HttpClientRequest.setHeaders(headers),
        HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id, method, params })
      ),
      mcpBounds,
      (response) => {
        onResponse(response)
        return readReply(response, id)
      }
    )
  }
}

const modernMeta = {
  "io.modelcontextprotocol/protocolVersion": MODERN_PROTOCOL_VERSION,
  "io.modelcontextprotocol/clientInfo": clientInfo,
  "io.modelcontextprotocol/clientCapabilities": {}
}

/** The headers every 2026-07-28 POST carries; `Mcp-Name` mirrors the tool named. */
const modernHeaders = (method: string, name?: string): Record<string, string> => ({
  "mcp-protocol-version": MODERN_PROTOCOL_VERSION,
  "mcp-method": method,
  ...(name === undefined ? {} : { "mcp-name": encodeHeaderValue(name) })
})

const lists = (versions: readonly string[], version: McpProtocolVersion): boolean => versions.includes(version)

const versionRefused = (code?: number): Effect.Effect<never, SilpoUnavailable> =>
  Effect.fail(new SilpoUnavailable({ reason: "ProtocolVersion", ...(code === undefined ? {} : { code }) }))

/** The preferred revision among those a server says it supports. */
const preferred = (versions: readonly string[]): Effect.Effect<McpProtocolVersion, SilpoUnavailable> => {
  if (lists(versions, MODERN_PROTOCOL_VERSION)) return Effect.succeed(MODERN_PROTOCOL_VERSION)
  if (lists(versions, LEGACY_PROTOCOL_VERSION)) return Effect.succeed(LEGACY_PROTOCOL_VERSION)
  return versionRefused()
}

/**
 * Which revision to speak, from the answer to `server/discover`. A server that lists 2026-07-28,
 * or turns the request away with an error only 2026-07-28 defines, is a 2026-07-28 server; one
 * that does neither is older and gets `initialize`.
 */
const negotiate = (post: Post): Effect.Effect<McpProtocolVersion, McpError> =>
  Effect.flatMap(
    post("server/discover", { _meta: modernMeta }, modernHeaders("server/discover")),
    (reply): Effect.Effect<McpProtocolVersion, SilpoUnavailable> => {
      switch (reply.kind) {
        case "result":
          return resultOf(reply).pipe(
            Effect.flatMap(decode(DiscoverResult)),
            Effect.flatMap(({ supportedVersions }) => preferred(supportedVersions))
          )
        case "error":
          if (reply.code === UNSUPPORTED_PROTOCOL_VERSION) {
            // It does not serve 2026-07-28 statelessly, so only the handshake is left to try.
            return decode(UnsupportedVersionData)(reply.data).pipe(
              Effect.flatMap(({ supported }) =>
                lists(supported, LEGACY_PROTOCOL_VERSION)
                  ? Effect.succeed(LEGACY_PROTOCOL_VERSION)
                  : versionRefused(reply.code)
              )
            )
          }
          return modernErrorCodes.has(reply.code)
            ? Effect.fail(new SilpoUnavailable({ reason: "RpcError", code: reply.code }))
            : Effect.succeed(LEGACY_PROTOCOL_VERSION)
        case "refused":
          return Effect.succeed(LEGACY_PROTOCOL_VERSION)
      }
    }
  )

type Request = (method: string, params: Readonly<Record<string, unknown>>) => Effect.Effect<unknown, McpError>

/** Reads every `tools/list` page, skipping tools refood cannot read and those `accept` refuses. */
const listAllTools = (request: Request, accept: (tool: RemoteTool) => boolean) =>
  Effect.gen(function* () {
    const tools: RemoteTool[] = []
    let cursor: string | undefined
    for (let page = 0; page < maxToolPages; page++) {
      const result = yield* decode(ListToolsResult)(
        yield* request("tools/list", cursor === undefined ? {} : { cursor })
      )
      for (const tool of result.tools) {
        // A tool refood cannot read is skipped here; if it is allowlisted, it reads as missing.
        const parsed = Schema.decodeUnknownOption(RemoteTool)(tool)
        if (Option.isSome(parsed) && accept(parsed.value)) tools.push(parsed.value)
      }
      cursor = result.nextCursor
      if (cursor === undefined) return tools
    }
    // More pages than any honest server needs.
    yield* Effect.fail(malformed)
    return tools
  })

/** A 2026-07-28 session: nothing to open or close, everything the server needs is in each request. */
const modernSession = (post: Post): McpSession => {
  const params = new Map<string, readonly ParamHeader[]>()
  const request = (method: string, body: Readonly<Record<string, unknown>>, headers = modernHeaders(method)) =>
    post(method, { ...body, _meta: modernMeta }, headers).pipe(Effect.flatMap(resultOf))
  return {
    protocolVersion: MODERN_PROTOCOL_VERSION,
    listTools: listAllTools(request, (tool) =>
      Option.match(paramHeaders(tool.inputSchema), {
        onNone: () => false,
        onSome: (headers) => {
          params.set(tool.name, headers)
          return true
        }
      })
    ),
    callTool: (name, args) => {
      const headers = modernHeaders("tools/call", name)
      for (const { path, header } of params.get(name) ?? []) {
        const text = headerText(valueAt(args, path))
        if (Option.isSome(text)) headers[`mcp-param-${header.toLowerCase()}`] = encodeHeaderValue(text.value)
      }
      return request("tools/call", { name, arguments: args }, headers).pipe(Effect.flatMap(decode(CallToolResult)))
    }
  }
}

/**
 * A 2025-11-25 session: `initialize`, then `notifications/initialized`, with the session id the
 * server assigns on every later request. The session is ended with `DELETE` when the scope closes.
 */
const legacySession = (
  http: HttpClient.HttpClient,
  url: string,
  accessToken: Redacted.Redacted
): Effect.Effect<McpSession, McpError, Scope.Scope> =>
  Effect.gen(function* () {
    let sessionId: Option.Option<string> = Option.none()
    let negotiated = false
    const post = makePost(http, url, accessToken, (response) => {
      if (Option.isNone(sessionId)) sessionId = Option.fromUndefinedOr(response.headers["mcp-session-id"])
    })
    const sessionHeaders = (): Record<string, string> => ({
      ...(negotiated ? { "mcp-protocol-version": LEGACY_PROTOCOL_VERSION } : {}),
      ...(Option.isSome(sessionId) ? { "mcp-session-id": sessionId.value } : {})
    })
    const request: Request = (method, params) => post(method, params, sessionHeaders()).pipe(Effect.flatMap(resultOf))

    const withSession = (request: HttpClientRequest.HttpClientRequest) =>
      HttpClientRequest.setHeaders(
        HttpClientRequest.bearerToken(request, Redacted.value(accessToken)),
        sessionHeaders()
      )
    // Registered first, so a failure after the server assigned a session still ends it.
    yield* Effect.addFinalizer(() =>
      Option.isNone(sessionId)
        ? Effect.void
        : exchange(
            http,
            withSession(HttpClientRequest.delete(url)),
            { timeout: "2 seconds", maxBytes: 0 },
            () => Effect.void
          ).pipe(Effect.ignore)
    )

    const initialized = yield* decode(InitializeResult)(
      yield* request("initialize", { protocolVersion: LEGACY_PROTOCOL_VERSION, capabilities: {}, clientInfo })
    )
    // The server answers with the version it will speak; refood takes it only if it speaks it too.
    if (initialized.protocolVersion !== LEGACY_PROTOCOL_VERSION) yield* versionRefused()
    negotiated = true

    yield* exchange(
      http,
      withSession(HttpClientRequest.post(url)).pipe(
        HttpClientRequest.setHeader("accept", "application/json, text/event-stream"),
        HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", method: "notifications/initialized" })
      ),
      mcpBounds,
      (response): Effect.Effect<void, McpError> =>
        response.status === 401
          ? Effect.fail(new McpUnauthorized())
          : response.status >= 200 && response.status < 300
            ? Effect.void
            : Effect.fail(new SilpoUnavailable({ reason: "HttpStatus", status: response.status }))
    )

    const session: McpSession = {
      protocolVersion: LEGACY_PROTOCOL_VERSION,
      listTools: listAllTools(request, () => true),
      callTool: (name, args) =>
        request("tools/call", { name, arguments: args }).pipe(Effect.flatMap(decode(CallToolResult)))
    }
    return session
  })

/**
 * Opens an MCP session at the newest revision both sides speak: `server/discover` first, then the
 * stateless 2026-07-28 form, or the 2025-11-25 handshake for a server that does not list it.
 */
export const openMcpSession = (
  http: HttpClient.HttpClient,
  url: string,
  accessToken: Redacted.Redacted
): Effect.Effect<McpSession, McpError, Scope.Scope> =>
  Effect.gen(function* () {
    const post = makePost(http, url, accessToken)
    const version = yield* negotiate(post)
    if (version === MODERN_PROTOCOL_VERSION) return modernSession(post)
    return yield* legacySession(http, url, accessToken)
  })
