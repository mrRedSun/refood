import { Config, Context, Layer, type Redacted, Schema } from "effect"

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"])

const SecureUrl = Schema.URL.check(
  Schema.makeFilter(
    (url: URL) =>
      url.protocol === "https:" ||
      (url.protocol === "http:" && loopbackHosts.has(url.hostname)) ||
      "must use https (http only for localhost)"
  )
)

export interface BotSettingsShape {
  readonly token: Redacted.Redacted
  /** Telegram's Bot API, or a local server of it. */
  readonly apiUrl: string
  /** The web app's origin, which link URLs start with. */
  readonly publicUrl: string
  readonly healthPort: number
}

/** The bot's settings, read from the environment once at start. */
export class BotSettings extends Context.Service<BotSettings, BotSettingsShape>()("@refood/bot/BotSettings") {
  static readonly config: Config.Config<BotSettingsShape> = Config.all({
    token: Config.Redacted("TELEGRAM_BOT_TOKEN"),
    apiUrl: Config.schema(SecureUrl, "TELEGRAM_API_URL").pipe(Config.withDefault(new URL("https://api.telegram.org"))),
    publicUrl: Config.schema(SecureUrl, "PUBLIC_URL"),
    healthPort: Config.Port("HEALTH_PORT").pipe(Config.withDefault(8081))
  }).pipe(
    Config.map((values) => ({
      token: values.token,
      apiUrl: values.apiUrl.href,
      publicUrl: values.publicUrl.origin,
      healthPort: values.healthPort
    }))
  )

  static readonly layer = Layer.effect(BotSettings, BotSettings.config)
}
