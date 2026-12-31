import { Effect, Option, type Redacted } from "effect"
import type { HttpClient } from "effect/http"
import { SILPO_TOOL_ALLOWLIST, TOOL_METHODS, type ToolAllowlist, type ToolMethod, toolHash } from "./Allowlist.ts"
import type { SilpoUnavailable } from "./Errors.ts"
import { type McpProtocolVersion, type McpUnauthorized, openMcpSession, type RemoteTool } from "./Mcp.ts"

/** One tool Silpo lists, with its hash and how it stands against the allowlist. */
export interface LiveTool {
  readonly name: string
  /** The tool as Silpo describes it, for a reviewer to check and to write its schema from. */
  readonly definition: RemoteTool
  readonly hash: string
  readonly method: Option.Option<ToolMethod>
  readonly matchesPin: boolean
}

/** What the live check saw: the revision negotiated with Silpo, and its tools. */
export interface LiveToolList {
  readonly protocolVersion: McpProtocolVersion
  readonly tools: readonly LiveTool[]
}

/**
 * Reads Silpo's live `tools/list` and hashes every tool, for the opt-in check in
 * scripts/silpo-live-tools.ts. It only lists: no tool is called. The runtime pin is the guard;
 * this warns early and gives a reviewer each tool's description, schemas and hash to pin.
 */
export const inspectLiveTools = (
  http: HttpClient.HttpClient,
  mcpUrl: string,
  accessToken: Redacted.Redacted,
  allowlist: ToolAllowlist = SILPO_TOOL_ALLOWLIST
): Effect.Effect<LiveToolList, SilpoUnavailable | McpUnauthorized> =>
  Effect.scoped(
    Effect.gen(function* () {
      const session = yield* openMcpSession(http, mcpUrl, accessToken)
      const listed = yield* session.listTools
      const tools = listed.map((tool): LiveTool => {
        const hash = toolHash(tool)
        const method = Option.fromUndefinedOr(
          TOOL_METHODS.find((candidate) => allowlist[candidate]?.name === tool.name)
        )
        return {
          name: tool.name,
          definition: tool,
          hash,
          method,
          matchesPin: Option.exists(method, (candidate) => allowlist[candidate]?.pin === hash)
        }
      })
      return { protocolVersion: session.protocolVersion, tools }
    })
  )
