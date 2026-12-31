import { MemberRepository } from "@refood/db"
import { type ExternalCaller, McpAuthenticator, McpHttpRoutes, McpTools } from "@refood/mcp-server"
import { ByteSize, Effect, Layer, Option } from "effect"
import { HttpIncomingMessage, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { ApiSettings } from "../Settings.ts"
import { McpTokens } from "./McpTokens.ts"
import { makeRateLimit } from "./RateLimit.ts"

/** A recipe with long steps fits well within this. */
const maxBodyBytes = 256_000

/** What a request's `Authorization` header stands for. */
type Identity =
  | { readonly _tag: "Anonymous" }
  | { readonly _tag: "NoHousehold" }
  | { readonly _tag: "Caller"; readonly caller: ExternalCaller }

/** Who a bearer token stands for, with the Household its Member belongs to now. */
const identifier = Effect.gen(function* () {
  const tokens = yield* McpTokens
  const members = yield* MemberRepository

  return Effect.fnUntraced(function* (authorization: string | undefined) {
    const bearer = /^Bearer ([\w-]+)$/iu.exec(authorization ?? "")?.[1]
    if (bearer === undefined) {
      return { _tag: "Anonymous" } satisfies Identity
    }
    const caller = yield* tokens.verify(bearer)
    if (Option.isNone(caller)) {
      return { _tag: "Anonymous" } satisfies Identity
    }
    const { memberId, scopes } = caller.value
    const householdId = Option.flatMap(yield* members.find(memberId), (member) => member.householdId)
    return Option.match(householdId, {
      onNone: (): Identity => ({ _tag: "NoHousehold" }),
      onSome: (id): Identity => ({ _tag: "Caller", caller: { memberId, householdId: id, scopes } })
    })
  })
})

const Authenticator = Layer.effect(
  McpAuthenticator,
  Effect.map(identifier, (identify) =>
    McpAuthenticator.of({
      authenticate: (authorization) =>
        Effect.map(identify(authorization), (identity) =>
          identity._tag === "Caller" ? Option.some(identity.caller) : Option.none()
        )
    })
  )
)

/**
 * Answers a request without a valid token with 401 and where to get one, before the MCP server
 * reads it, and bounds how much and how often a caller may send.
 */
const Gate = HttpRouter.middleware(
  Effect.gen(function* () {
    const settings = yield* ApiSettings
    const identify = yield* identifier
    // Per Member and hour: a busy client polling an import stays well inside it.
    const limit = makeRateLimit(1200)
    const metadataUrl = `${settings.origin}/.well-known/oauth-protected-resource/mcp`

    return (handler) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const authorization = request.headers["authorization"]
        const identity = yield* identify(authorization)
        if (identity._tag === "Anonymous") {
          const error = authorization === undefined ? "" : `, error="invalid_token"`
          return HttpServerResponse.empty({
            status: 401,
            headers: { "www-authenticate": `Bearer resource_metadata="${metadataUrl}"${error}` }
          })
        }
        if (identity._tag === "NoHousehold") {
          // Not a token problem, so no 401: asking the client to sign in again would loop.
          return HttpServerResponse.jsonUnsafe({ error: "household_required" }, { status: 403 })
        }
        if (!(yield* limit(identity.caller.memberId))) {
          return HttpServerResponse.empty({ status: 429 })
        }
        return yield* Effect.provideService(handler, HttpIncomingMessage.MaxBodySize, ByteSize.bytes(maxBodyBytes))
      })
  })
)

/** `/mcp` with the tools of `packages/mcp-server`, behind refood's own tokens. */
export const McpEndpoint = McpHttpRoutes.pipe(
  Layer.provide(Gate.layer),
  Layer.provide(McpTools.layer),
  Layer.provide(Authenticator)
)
