import { assert, describe, it } from "@effect/vitest"
import { Effect, Option } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { SILPO_MCP_URL } from "../src/index.ts"
import { authorizationUrl, discoverAuthorizationServer, registerClient, wellKnownUrl } from "../src/OAuth.ts"

const ISSUER = "https://auth.silpo.example"

const serverMetadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/authorize`,
  token_endpoint: `${ISSUER}/token`,
  registration_endpoint: `${ISSUER}/register`,
  code_challenge_methods_supported: ["S256"]
}

/** Answers each URL from a table; anything else is 404. */
const serving = (table: Readonly<Record<string, unknown>>) =>
  HttpClient.make((request, url) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        url.href in table
          ? new Response(JSON.stringify(table[url.href]), {
              status: 200,
              headers: { "content-type": "application/json" }
            })
          : new Response(null, { status: 404 })
      )
    )
  )

const resourceUrl = "https://mcp.silpo.ua/.well-known/oauth-protected-resource/mcp"
const serverUrl = `${ISSUER}/.well-known/oauth-authorization-server`

describe("metadata discovery", () => {
  it("inserts the well-known segment after the host", () => {
    assert.strictEqual(wellKnownUrl(SILPO_MCP_URL, "oauth-protected-resource"), resourceUrl)
    assert.strictEqual(
      wellKnownUrl("https://auth.silpo.example/tenant/", "oauth-authorization-server"),
      "https://auth.silpo.example/.well-known/oauth-authorization-server/tenant"
    )
  })

  it.effect("finds the server through the protected resource metadata", () =>
    Effect.gen(function* () {
      const metadata = yield* discoverAuthorizationServer(
        serving({
          [resourceUrl]: { resource: SILPO_MCP_URL, authorization_servers: [ISSUER] },
          [serverUrl]: serverMetadata
        }),
        SILPO_MCP_URL
      )
      assert.strictEqual(metadata.token_endpoint, `${ISSUER}/token`)
    })
  )

  it.effect("refuses metadata for another resource, another issuer, plain http or no S256", () =>
    Effect.gen(function* () {
      const reason = (table: Readonly<Record<string, unknown>>) =>
        Effect.flip(discoverAuthorizationServer(serving(table), SILPO_MCP_URL)).pipe(
          Effect.map((error) => error.reason)
        )
      const resource = { resource: SILPO_MCP_URL, authorization_servers: [ISSUER] }
      assert.strictEqual(
        yield* reason({
          [resourceUrl]: { ...resource, resource: "https://other.example/mcp" },
          [serverUrl]: serverMetadata
        }),
        "Metadata"
      )
      assert.strictEqual(
        yield* reason({ [resourceUrl]: resource, [serverUrl]: { ...serverMetadata, issuer: "https://evil.example" } }),
        "Metadata"
      )
      assert.strictEqual(
        yield* reason({
          [resourceUrl]: resource,
          [serverUrl]: { ...serverMetadata, token_endpoint: "http://auth.silpo.example/token" }
        }),
        "Metadata"
      )
      assert.strictEqual(
        yield* reason({
          [resourceUrl]: resource,
          [serverUrl]: { ...serverMetadata, code_challenge_methods_supported: ["plain"] }
        }),
        "Metadata"
      )
    })
  )
})

describe("client registration", () => {
  it.effect("registers a public web client for the callback, with PKCE and refresh", () =>
    Effect.gen(function* () {
      const sent: unknown[] = []
      const registering = HttpClient.make((request) =>
        Effect.sync(() => {
          sent.push(request.body._tag === "Uint8Array" ? JSON.parse(new TextDecoder().decode(request.body.body)) : null)
          return HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify({ client_id: "c-1", token_endpoint_auth_method: "none" }), {
              status: 201,
              headers: { "content-type": "application/json" }
            })
          )
        })
      )
      const clientId = yield* registerClient(registering, serverMetadata, "https://refood.example/silpo/callback")
      assert.strictEqual(clientId, "c-1")
      assert.deepStrictEqual(sent, [
        {
          client_name: "refood",
          application_type: "web",
          redirect_uris: ["https://refood.example/silpo/callback"],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none"
        }
      ])
    })
  )

  it.effect("refuses a registration that comes back with a client secret", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        registerClient(
          serving({ [`${ISSUER}/register`]: { client_id: "c-1", client_secret: "invented-secret" } }),
          serverMetadata,
          "https://refood.example/silpo/callback"
        )
      )
      assert.strictEqual(error.reason, "Registration")
    })
  )
})

describe("authorization URL", () => {
  it("carries every parameter the request needs, and a scope only when one is set", () => {
    const url = new URL(
      authorizationUrl(serverMetadata, {
        clientId: "c-1",
        redirectUri: "https://refood.example/silpo/callback",
        resource: SILPO_MCP_URL,
        challenge: "challenge-invented",
        state: "state-invented",
        scope: Option.none()
      })
    )
    assert.deepStrictEqual(Object.fromEntries(url.searchParams), {
      response_type: "code",
      client_id: "c-1",
      redirect_uri: "https://refood.example/silpo/callback",
      code_challenge: "challenge-invented",
      code_challenge_method: "S256",
      state: "state-invented",
      resource: SILPO_MCP_URL
    })
  })
})
