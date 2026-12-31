import { McpAuthRepository } from "@refood/db"
import type { McpScope, MemberId } from "@refood/domain"
import { Context, Effect, Layer, Option } from "effect"
import { ApiSettings } from "../Settings.ts"
import { hashToken, isTokenShape } from "../Tokens.ts"
import { personalTokenPrefix } from "./Rules.ts"

/** Who calls `/mcp`. */
export interface McpCaller {
  readonly memberId: MemberId
  /** None for a personal token. */
  readonly clientId: Option.Option<string>
  readonly scopes: readonly McpScope[]
}

/** The `/mcp` resource identifier, the only audience a token is issued for or accepted with. */
export const mcpResource = (origin: string): string => `${origin}/mcp`

/**
 * Token validation for `/mcp`: an access token issued for it, or a personal token. It looks tokens
 * up only in refood's own tables, so an Authelia or Silpo token is never accepted or passed on.
 */
export class McpTokens extends Context.Service<
  McpTokens,
  { readonly verify: (bearer: string) => Effect.Effect<Option.Option<McpCaller>> }
>()("@refood/api/McpTokens") {
  static readonly layer = Layer.effect(
    McpTokens,
    Effect.gen(function* () {
      const settings = yield* ApiSettings
      const repository = yield* McpAuthRepository
      const audience = mcpResource(settings.origin)

      const verify = Effect.fn("McpTokens.verify")(function* (bearer: string) {
        if (bearer.startsWith(personalTokenPrefix)) {
          const found = yield* repository.findPersonalToken(hashToken(bearer))
          return Option.map(found, (token): McpCaller => ({ ...token, clientId: Option.none() }))
        }
        if (!isTokenShape(bearer)) {
          return Option.none<McpCaller>()
        }
        const found = yield* repository.findAccessToken(hashToken(bearer))
        return found.pipe(
          Option.filter((record) => record.resource === audience),
          Option.map((record): McpCaller => ({
            memberId: record.memberId,
            clientId: Option.some(record.clientId),
            scopes: record.scopes
          }))
        )
      })

      return McpTokens.of({ verify })
    })
  )
}
