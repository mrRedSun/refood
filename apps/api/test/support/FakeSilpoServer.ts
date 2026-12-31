import { Effect, Layer } from "effect"
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { createHash, randomBytes } from "node:crypto"

// An invented Silpo authorization server behind a fake HttpClient. Nothing here is real Silpo data.

export const silpoMcpUrl = "https://mcp.silpo.test/mcp"
const issuer = "https://auth.silpo.test"

const answer = (request: HttpClientRequest.HttpClientRequest, status: number, body: unknown) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
  )

const formOf = (request: HttpClientRequest.HttpClientRequest) =>
  new URLSearchParams(request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : "")

/** What the person at Silpo's page does, and what a hostile response may change. */
export interface Decision {
  readonly deny?: boolean
  readonly iss?: string
}

/**
 * An authorization server that keeps OAuth's rules: a code works once, for the client and redirect
 * it was issued to, and only with the verifier of its S256 challenge.
 */
export const makeSilpoServer = () => {
  const codes = new Map<string, URLSearchParams>()
  const revoked: string[] = []
  let tokens = 0

  const token = (form: URLSearchParams) => {
    const code = form.get("code") ?? ""
    const request = codes.get(code)
    codes.delete(code)
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url")
    const good =
      form.get("grant_type") === "authorization_code" &&
      request?.get("code_challenge") === challenge &&
      request.get("client_id") === form.get("client_id") &&
      request.get("redirect_uri") === form.get("redirect_uri")
    if (!good) {
      return { status: 400, body: { error: "invalid_grant" } }
    }
    tokens += 1
    return {
      status: 200,
      body: {
        access_token: `silpo-access-${String(tokens)}`,
        refresh_token: `silpo-refresh-${String(tokens)}`,
        token_type: "Bearer",
        expires_in: 3600
      }
    }
  }

  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) =>
      Effect.sync(() => {
        switch (url.origin + url.pathname) {
          case "https://mcp.silpo.test/.well-known/oauth-protected-resource/mcp":
            return answer(request, 200, { resource: silpoMcpUrl, authorization_servers: [issuer] })
          case `${issuer}/.well-known/oauth-authorization-server`:
            return answer(request, 200, {
              issuer,
              authorization_endpoint: `${issuer}/authorize`,
              token_endpoint: `${issuer}/token`,
              revocation_endpoint: `${issuer}/revoke`,
              code_challenge_methods_supported: ["S256"],
              client_id_metadata_document_supported: true,
              authorization_response_iss_parameter_supported: true
            })
          case `${issuer}/token`: {
            const { body, status } = token(formOf(request))
            return answer(request, status, body)
          }
          case `${issuer}/revoke`:
            revoked.push(formOf(request).get("token") ?? "")
            return answer(request, 200, {})
          default:
            return answer(request, 404, {})
        }
      })
    )
  )

  /** The person decides on the authorization page: the address their browser is sent back to. */
  const authorize = (authorizationUrl: string, decision: Decision = {}): string => {
    const params = new URL(authorizationUrl).searchParams
    const back = new URL(params.get("redirect_uri") ?? "")
    back.searchParams.set("state", params.get("state") ?? "")
    back.searchParams.set("iss", decision.iss ?? issuer)
    if (decision.deny === true) {
      back.searchParams.set("error", "access_denied")
    } else {
      const code = randomBytes(16).toString("hex")
      codes.set(code, params)
      back.searchParams.set("code", code)
    }
    return back.href
  }

  return { http, authorize, revoked }
}
