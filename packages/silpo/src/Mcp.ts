import { Data, Effect, Option, Redacted, Schema, type Scope } from "effect"
import { Sse } from "effect/encoding"
import { type HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { SilpoUnavailable } from "./Errors.ts"
import { exchange, mcpBounds, parseJson, readBody } from "./Http.ts"
import { required } from "./Require.ts"

// A small MCP client over Streamable HTTP: JSON-RPC 2.0 posted to one endpoint, answered with
// either a JSON body or an SSE stream that carries the response. Internal to packages/silpo:
// callers reach Silpo's tools only through the typed methods in Tools.ts.

/** The MCP protocol version refood speaks, pinned (MCP specification dated 2026-07-28). */
export const MCP_PROTOCOL_VERSION = "2026-07-28"

/** Silpo answered 401: the access token is expired or revoked. */
export class McpUnauthorized extends Data.TaggedError("McpUnauthorized") {}

const RequestId = Schema.Union([Schema.String, Schema.Number])

const JsonRpcResponse = Schema.Struct({
  jsonrpc: Schema.Literal("2.0"),
  id: RequestId,
  result: Schema.optionalKey(Schema.Unknown),
  error: Schema.optionalKey(Schema.Struct({ code: Schema.Number, message: Schema.String }))
})

const InitializeResult = Schema.Struct({ protocolVersion: Schema.String })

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
  readonly listTools: Effect.Effect<readonly RemoteTool[], SilpoUnavailable | McpUnauthorized>
  readonly callTool: (
    name: string,
    args: Readonly<Record<string, unknown>>
  ) => Effect.Effect<CallToolResult, SilpoUnavailable | McpUnauthorized>
}

const malformed = new SilpoUnavailable({ reason: "MalformedResponse" })

const decode =
  <S extends Schema.Decoder<unknown>>(schema: S) =>
  (value: unknown): Effect.Effect<S["Type"], SilpoUnavailable> =>
    Schema.decodeUnknownEffect(schema)(value).pipe(Effect.mapError(() => malformed))

const contentType = (response: HttpClientResponse.HttpClientResponse): string =>
  (response.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase() ?? ""

type JsonRpcResponse = typeof JsonRpcResponse.Type

/** The response with id `id` from an SSE stream, read until it arrives. */
const readSseResponse = (
  response: HttpClientResponse.HttpClientResponse,
  id: number
): Effect.Effect<JsonRpcResponse, SilpoUnavailable> => {
  let found: Option.Option<JsonRpcResponse> = Option.none()
  let broken = false
  const parser = Sse.makeParser(
    (event) => {
      if (event._tag !== "Event" || Option.isSome(found)) return
      try {
        const message: unknown = JSON.parse(event.data)
        if (Schema.is(JsonRpcResponse)(message) && message.id === id) found = Option.some(message)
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

/** The JSON-RPC response with id `id`, from a JSON body or from the SSE stream that carries it. */
const readResponse = (
  response: HttpClientResponse.HttpClientResponse,
  id: number
): Effect.Effect<JsonRpcResponse, SilpoUnavailable | McpUnauthorized> => {
  if (response.status === 401) return Effect.fail(new McpUnauthorized())
  if (response.status < 200 || response.status >= 300) {
    return Effect.fail(new SilpoUnavailable({ reason: "HttpStatus" }))
  }
  switch (contentType(response)) {
    case "application/json":
      return readBody(response, mcpBounds.maxBytes).pipe(
        Effect.flatMap(parseJson),
        Effect.flatMap(decode(JsonRpcResponse)),
        Effect.filterOrFail(
          (message) => message.id === id,
          () => malformed
        )
      )
    case "text/event-stream":
      return readSseResponse(response, id)
    default:
      return Effect.fail(malformed)
  }
}

/**
 * Opens an MCP session: `initialize` at the pinned protocol version, then `notifications/initialized`.
 * The session is ended with `DELETE` when the scope closes.
 */
export const openMcpSession = (
  http: HttpClient.HttpClient,
  url: string,
  accessToken: Redacted.Redacted
): Effect.Effect<McpSession, SilpoUnavailable | McpUnauthorized, Scope.Scope> =>
  Effect.gen(function* () {
    let nextId = 1
    let sessionId: Option.Option<string> = Option.none()
    let negotiated = false

    const withHeaders = (request: HttpClientRequest.HttpClientRequest): HttpClientRequest.HttpClientRequest => {
      let next = request.pipe(
        HttpClientRequest.bearerToken(Redacted.value(accessToken)),
        HttpClientRequest.setHeader("accept", "application/json, text/event-stream")
      )
      if (negotiated) next = HttpClientRequest.setHeader(next, "mcp-protocol-version", MCP_PROTOCOL_VERSION)
      if (Option.isSome(sessionId)) next = HttpClientRequest.setHeader(next, "mcp-session-id", sessionId.value)
      return next
    }

    const request = (method: string, params: Readonly<Record<string, unknown>>) =>
      Effect.gen(function* () {
        const id = nextId++
        const message = yield* exchange(
          http,
          withHeaders(HttpClientRequest.post(url)).pipe(
            HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", id, method, params })
          ),
          mcpBounds,
          (response) =>
            Effect.gen(function* () {
              if (Option.isNone(sessionId)) {
                sessionId = Option.fromUndefinedOr(response.headers["mcp-session-id"])
              }
              return yield* readResponse(response, id)
            })
        )
        if (message.error !== undefined) yield* Effect.fail(new SilpoUnavailable({ reason: "RpcError" }))
        return message.result
      })

    const notify = (method: string) =>
      exchange(
        http,
        withHeaders(HttpClientRequest.post(url)).pipe(HttpClientRequest.bodyJsonUnsafe({ jsonrpc: "2.0", method })),
        mcpBounds,
        (response): Effect.Effect<void, SilpoUnavailable | McpUnauthorized> =>
          response.status === 401
            ? Effect.fail(new McpUnauthorized())
            : response.status >= 200 && response.status < 300
              ? Effect.void
              : Effect.fail(new SilpoUnavailable({ reason: "HttpStatus" }))
      )

    const initialized = yield* decode(InitializeResult)(
      yield* request("initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "refood", version: "1.0.0" }
      })
    )
    if (initialized.protocolVersion !== MCP_PROTOCOL_VERSION) {
      yield* Effect.fail(new SilpoUnavailable({ reason: "ProtocolVersion" }))
    }
    negotiated = true
    yield* notify("notifications/initialized")

    yield* Effect.addFinalizer(() =>
      Option.isNone(sessionId)
        ? Effect.void
        : exchange(
            http,
            withHeaders(HttpClientRequest.delete(url)),
            { timeout: "2 seconds", maxBytes: 0 },
            () => Effect.void
          ).pipe(Effect.ignore)
    )

    const listTools = Effect.gen(function* () {
      const tools: RemoteTool[] = []
      let cursor: string | undefined
      for (let page = 0; page < maxToolPages; page++) {
        const result = yield* decode(ListToolsResult)(
          yield* request("tools/list", cursor === undefined ? {} : { cursor })
        )
        for (const tool of result.tools) {
          // A tool refood cannot read is skipped here; if it is allowlisted, it reads as missing.
          const parsed = Schema.decodeUnknownOption(RemoteTool)(tool)
          if (Option.isSome(parsed)) tools.push(parsed.value)
        }
        cursor = result.nextCursor
        if (cursor === undefined) return tools
      }
      // More pages than any honest server needs.
      yield* Effect.fail(malformed)
      return tools
    })

    const callTool = (name: string, args: Readonly<Record<string, unknown>>) =>
      request("tools/call", { name, arguments: args }).pipe(Effect.flatMap(decode(CallToolResult)))

    return { listTools, callTool }
  })
