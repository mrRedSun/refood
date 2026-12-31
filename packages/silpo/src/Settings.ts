import { Config, Context, Data, Effect, Layer, Option, Redacted } from "effect"
import { SILPO_TOOL_ALLOWLIST, type ToolAllowlist } from "./Allowlist.ts"

/** The MCP server refood talks to. Only an opt-in check points elsewhere. */
export const SILPO_MCP_URL = "https://mcp.silpo.ua/mcp"

/** A token encryption key and the id stored beside every ciphertext it made. */
export interface TokenKey {
  readonly id: string
  readonly key: Redacted.Redacted<Uint8Array>
}

export interface SilpoSettingsShape {
  readonly mcpUrl: string
  /** refood's OAuth callback, served by apps/api. */
  readonly redirectUri: string
  /** The Client ID Metadata Document apps/api serves, used where Silpo supports CIMD (ADR 0005). */
  readonly clientMetadataUrl: Option.Option<string>
  /** Scopes to ask Silpo for. None asks for Silpo's default. */
  readonly scope: Option.Option<string>
  /** The key that encrypts; the first entry of `SILPO_TOKEN_KEYS`. */
  readonly currentKey: TokenKey
  /** Every key that may decrypt, the current one included. */
  readonly keys: ReadonlyMap<string, TokenKey>
  /**
   * The tools a session may call. `layerConfig` always uses the reviewed `SILPO_TOOL_ALLOWLIST`;
   * only tests pass another, over invented tools.
   */
  readonly toolAllowlist: ToolAllowlist
}

export class SilpoSettingsInvalid extends Data.TaggedError("SilpoSettingsInvalid")<{ readonly message: string }> {}

const keyIdPattern = /^[A-Za-z0-9_-]{1,32}$/

interface TokenKeys {
  readonly currentKey: TokenKey
  readonly keys: ReadonlyMap<string, TokenKey>
}

const readTokenKeys = (value: string): TokenKeys | string => {
  const keys = new Map<string, TokenKey>()
  let currentKey: TokenKey | undefined
  for (const [index, entry] of value.split(",").entries()) {
    const separator = entry.indexOf(":")
    const id = entry.slice(0, separator).trim()
    if (separator < 0 || !keyIdPattern.test(id)) {
      return `SILPO_TOKEN_KEYS entry ${String(index + 1)} needs the form id:base64`
    }
    const bytes = Buffer.from(entry.slice(separator + 1).trim(), "base64")
    if (bytes.length !== 32) return `SILPO_TOKEN_KEYS key "${id}" must be 32 bytes`
    if (keys.has(id)) return `SILPO_TOKEN_KEYS repeats the key id "${id}"`
    const key: TokenKey = { id, key: Redacted.make(new Uint8Array(bytes)) }
    keys.set(id, key)
    currentKey ??= key
  }
  return currentKey === undefined ? "SILPO_TOKEN_KEYS holds no key" : { currentKey, keys }
}

/**
 * Parses `SILPO_TOKEN_KEYS`: comma-separated `id:base64` entries of 32-byte AES-256 keys. The first
 * encrypts; all of them decrypt, so a new key can go first while old rows are re-encrypted. The
 * error never repeats a key.
 */
export const parseTokenKeys = (value: Redacted.Redacted): Effect.Effect<TokenKeys, SilpoSettingsInvalid> => {
  const parsed = readTokenKeys(Redacted.value(value))
  return typeof parsed === "string"
    ? Effect.fail(new SilpoSettingsInvalid({ message: parsed }))
    : Effect.succeed(parsed)
}

export class SilpoSettings extends Context.Service<SilpoSettings, SilpoSettingsShape>()("@refood/silpo/SilpoSettings") {
  /** Reads `SILPO_MCP_URL`, `SILPO_REDIRECT_URI`, `SILPO_CLIENT_METADATA_URL`, `SILPO_SCOPE` and `SILPO_TOKEN_KEYS`. */
  static readonly layerConfig = Layer.effect(
    SilpoSettings,
    Effect.gen(function* () {
      const mcpUrl = yield* Config.URL("SILPO_MCP_URL").pipe(Config.withDefault(new URL(SILPO_MCP_URL)))
      const redirectUri = yield* Config.URL("SILPO_REDIRECT_URI")
      const clientMetadataUrl = yield* Config.option(Config.URL("SILPO_CLIENT_METADATA_URL"))
      const scope = yield* Config.option(Config.NonEmptyString("SILPO_SCOPE"))
      const keys = yield* parseTokenKeys(yield* Config.Redacted("SILPO_TOKEN_KEYS"))
      return SilpoSettings.of({
        mcpUrl: mcpUrl.href,
        redirectUri: redirectUri.href,
        clientMetadataUrl: Option.map(clientMetadataUrl, (url) => url.href),
        scope,
        ...keys,
        toolAllowlist: SILPO_TOOL_ALLOWLIST
      })
    })
  )
}
