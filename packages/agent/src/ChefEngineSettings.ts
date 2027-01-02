import { ClaudeEffort } from "@refood/domain"
import { Config, Context, Effect, FileSystem, Layer, Option, Redacted, Schema } from "effect"

// Which engine answers chat turns, and how Claude is reached. Read from the environment once at
// start; the app's settings may then choose another model and effort (`ChefModelSource`). Only the
// chat is affected: every other model call stays on the `MODEL_*` endpoint.

export const defaultClaudeModel = "claude-sonnet-5-6"
export const defaultClaudeEffort: ClaudeEffort = "medium"

export interface ClaudeSettings {
  readonly _tag: "Claude"
  /** An Anthropic-compatible gateway; none asks Anthropic. */
  readonly baseUrl: Option.Option<string>
  /** None when no key is configured or its file cannot be read: every turn then falls back. */
  readonly apiKey: Option.Option<Redacted.Redacted>
  readonly model: string
  readonly effort: ClaudeEffort
  /** Where the Claude Code process finds its system tools. */
  readonly path: string
  /** Certificates a gateway's own authority signed with. */
  readonly caCertificates: Option.Option<string>
}

export type ChefEngineChoice = { readonly _tag: "OpenCode" } | ClaudeSettings

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"])

/** The key travels with every request, so plain HTTP is for this machine only. */
const GatewayUrl = Schema.URL.check(
  Schema.makeFilter(
    (url: URL) =>
      url.protocol === "https:" ||
      (url.protocol === "http:" && loopbackHosts.has(url.hostname)) ||
      "must use https (http only for localhost)"
  )
)

const engineConfig = Config.schema(Schema.Literals(["opencode", "claude-agent-sdk"]), "REFOOD_CHEF_ENGINE").pipe(
  Config.withDefault("opencode")
)

const claudeConfig = Config.all({
  baseUrl: Config.option(Config.schema(GatewayUrl, "REFOOD_CLAUDE_BASE_URL")),
  apiKey: Config.option(Config.Redacted("REFOOD_CLAUDE_API_KEY")),
  apiKeyFile: Config.option(Config.String("REFOOD_CLAUDE_API_KEY_FILE")),
  model: Config.NonEmptyString("REFOOD_CLAUDE_MODEL").pipe(Config.withDefault(defaultClaudeModel)),
  effort: Config.schema(ClaudeEffort, "REFOOD_CLAUDE_EFFORT").pipe(Config.withDefault(defaultClaudeEffort)),
  path: Config.String("PATH").pipe(Config.withDefault("/usr/local/bin:/usr/bin:/bin")),
  caCertificates: Config.option(Config.String("NODE_EXTRA_CA_CERTS"))
})

const usable = (key: Redacted.Redacted): Option.Option<Redacted.Redacted> => {
  const value = Redacted.value(key).trim()
  return value === "" ? Option.none() : Option.some(Redacted.make(value))
}

/** The key in a secret file. A file that cannot be read counts as no key, and is logged. */
const keyFromFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (files) => files.readFileString(path)).pipe(
    Effect.timeout("5 seconds"),
    Effect.map((text) => usable(Redacted.make(text))),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning("REFOOD_CLAUDE_API_KEY_FILE could not be read", { error: error._tag }),
        Option.none<Redacted.Redacted>()
      )
    )
  )

export class ChefEngineSettings extends Context.Service<ChefEngineSettings, ChefEngineChoice>()(
  "@refood/agent/ChefEngineSettings"
) {
  static readonly layer = Layer.effect(
    ChefEngineSettings,
    Effect.gen(function* () {
      const engine = yield* engineConfig
      if (engine === "opencode") {
        return { _tag: "OpenCode" } as const
      }
      const { apiKey, apiKeyFile, ...claude } = yield* claudeConfig
      const given = Option.flatMap(apiKey, usable)
      const key = Option.isSome(given) || Option.isNone(apiKeyFile) ? given : yield* keyFromFile(apiKeyFile.value)
      if (Option.isNone(key)) {
        yield* Effect.logWarning("The chef is set to Claude and has no key, so every turn falls back")
      }
      return {
        ...claude,
        _tag: "Claude",
        apiKey: key,
        baseUrl: Option.map(claude.baseUrl, (url) => url.href.replace(/\/$/u, ""))
      } as const
    })
  )

  /** refood's own loop over the `MODEL_*` endpoint. */
  static readonly openCode = Layer.succeed(ChefEngineSettings, { _tag: "OpenCode" })
}
