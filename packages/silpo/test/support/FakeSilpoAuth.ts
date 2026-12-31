import { Effect, Layer } from "effect"
import { HttpClient, HttpClientResponse, type HttpClientRequest } from "effect/http"

/** An invented MCP server and authorization server; no request leaves the process. */
export const resource = "https://mcp.example-silpo.test/mcp"
export const issuer = "https://auth.example-silpo.test"

export interface SeenRequest {
  readonly method: string
  readonly url: string
  readonly form: URLSearchParams
}

export type Route = (request: SeenRequest) => Response | undefined

const formOf = (request: HttpClientRequest.HttpClientRequest): URLSearchParams => {
  const body = request.body
  return body._tag === "Uint8Array" ? new URLSearchParams(new TextDecoder().decode(body.body)) : new URLSearchParams()
}

export const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

export const resourceMetadata = { resource, authorization_servers: [issuer] }

export const serverMetadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  code_challenge_methods_supported: ["S256"],
  authorization_response_iss_parameter_supported: true
}

/** A client that answers from `route` and records every request it was asked to send. */
export const fakeHttp = (route: Route) => {
  const seen: SeenRequest[] = []
  const client = HttpClient.make((request) =>
    Effect.sync(() => {
      const seenRequest = { method: request.method, url: request.url, form: formOf(request) }
      seen.push(seenRequest)
      return HttpClientResponse.fromWeb(request, route(seenRequest) ?? new Response("not found", { status: 404 }))
    })
  )
  return { seen, layer: Layer.succeed(HttpClient.HttpClient, client) }
}

/** Serves both metadata documents at their well-known paths. */
export const metadataRoute =
  (overrides: { readonly resource?: object; readonly server?: object } = {}): Route =>
  (request) => {
    if (request.url === "https://mcp.example-silpo.test/.well-known/oauth-protected-resource/mcp") {
      return json({ ...resourceMetadata, ...overrides.resource })
    }
    if (request.url === `${issuer}/.well-known/oauth-authorization-server`) {
      return json({ ...serverMetadata, ...overrides.server })
    }
    return undefined
  }
