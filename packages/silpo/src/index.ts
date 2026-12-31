/** The package name, which apps/api checks that it resolves. */
export const packageName = "@refood/silpo"
export { ALLOWED_KINDS, type AllowedKind, EXCLUDED_KINDS, SILPO_TOOL_ALLOWLIST, type ToolMethod } from "./Allowlist.ts"
export type { CartChangeResult, CartUndoResult } from "./CartSync.ts"
export * from "./Errors.ts"
export { MCP_PROTOCOL_VERSION } from "./Mcp.ts"
export {
  PendingSilpoAuthorization,
  type SilpoAccessError,
  type SilpoActor,
  SilpoAuthorizationCallback,
  SilpoClient,
  type SilpoClientShape,
  type SilpoSession,
  type SilpoSessionError
} from "./SilpoClient.ts"
export { SILPO_MCP_URL, SilpoSettings, SilpoSettingsInvalid, type SilpoSettingsShape } from "./Settings.ts"
export { SilpoProduct, SilpoProductDetails } from "./Tools.ts"
export { inspectLiveTools, type LiveTool } from "./LiveCheck.ts"
