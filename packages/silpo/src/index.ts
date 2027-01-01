/** The package name, which apps/api checks that it resolves. */
export const packageName = "@refood/silpo"
export {
  ALLOWED_KINDS,
  type AllowedKind,
  type AllowedTool,
  EXCLUDED_KINDS,
  METHOD_KINDS,
  SILPO_TOOL_ALLOWLIST,
  TOOL_METHODS,
  type ToolAllowlist,
  type ToolMethod
} from "./Allowlist.ts"
export type { CartChangeResult, CartUndoResult } from "./CartSync.ts"
export * from "./Errors.ts"
export { type McpProtocolVersion, SUPPORTED_PROTOCOL_VERSIONS } from "./Mcp.ts"
export { clientMetadata } from "./OAuth.ts"
export { probeSilpo } from "./Probe.ts"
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
export {
  type CartProductMeta,
  DELIVERY_TYPES,
  type DeliveryType,
  SilpoProduct,
  SilpoProductDetails,
  SilpoSpecialPrice,
  type SilpoCartEntry
} from "./Tools.ts"
export { inspectLiveTools, type LiveTool, type LiveToolList } from "./LiveCheck.ts"
