import { Effect, Option, type Redacted } from "effect"
import type { HttpClient } from "effect/http"
import { SILPO_TOOL_ALLOWLIST, TOOL_METHODS, type ToolMethod, toolHash } from "./Allowlist.ts"
import type { SilpoUnavailable } from "./Errors.ts"
import { type McpUnauthorized, openMcpSession } from "./Mcp.ts"

/** One tool Silpo lists, with its hash and how it stands against the allowlist. */
export interface LiveTool {
  readonly name: string
  readonly hash: string
  readonly method: Option.Option<ToolMethod>
  readonly matchesPin: boolean
}

/**
 * Reads Silpo's live `tools/list` and hashes every tool, for the opt-in check in
 * scripts/silpo-live-tools.ts. It only lists: no tool is called. The runtime pin is the guard;
 * this warns early and gives a reviewer the names and hashes to pin.
 */
export const inspectLiveTools = (
  http: HttpClient.HttpClient,
  mcpUrl: string,
  accessToken: Redacted.Redacted
): Effect.Effect<readonly LiveTool[], SilpoUnavailable | McpUnauthorized> =>
  Effect.scoped(
    Effect.gen(function* () {
      const session = yield* openMcpSession(http, mcpUrl, accessToken)
      const tools = yield* session.listTools
      return tools.map((tool): LiveTool => {
        const hash = toolHash(tool)
        const method = Option.fromUndefinedOr(
          TOOL_METHODS.find((candidate) => SILPO_TOOL_ALLOWLIST[candidate].name === tool.name)
        )
        return {
          name: tool.name,
          hash,
          method,
          matchesPin: Option.exists(method, (candidate) => SILPO_TOOL_ALLOWLIST[candidate].pin === hash)
        }
      })
    })
  )
