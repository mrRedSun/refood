import { defaultInviteLifetime } from "@refood/domain"
import { Config, Context, Duration, Layer, Option, type Redacted, Schema } from "effect"

const loopbackHosts = new Set(["localhost", "127.0.0.1", "[::1]"])

/** An address the app trusts for sign-in and its own links: HTTPS, or plain HTTP on this machine for development. */
export const isSecureOrLoopback = (url: URL): boolean =>
  url.protocol === "https:" || (url.protocol === "http:" && loopbackHosts.has(url.hostname))

const SecureUrl = Schema.URL.check(
  Schema.makeFilter((url: URL) => isSecureOrLoopback(url) || "must use https (http only for localhost)")
)

const secureUrl = (name: string) => Config.schema(SecureUrl, name)

const AbsolutePath = Schema.String.check(Schema.isPattern(/^\//u, { message: "must be an absolute path" }))

const ImageBytes = Schema.NumberFromString.check(
  Schema.isInt(),
  Schema.isBetween({ minimum: 1024, maximum: 50 * 1024 * 1024 })
)

/** Settings for signing in with Authelia over OIDC. */
export interface OidcSettings {
  /** The issuer exactly as the provider names itself; discovery is read from it. */
  readonly issuer: string
  readonly clientId: string
  readonly clientSecret: Redacted.Redacted
  /** Where the provider sends the browser back, registered with the provider for this client. */
  readonly redirectUrl: string
}

/** Settings for stored images and the dish photo finder. */
export interface MediaSettings {
  /** The directory images are kept in, on a persistent volume. */
  readonly root: string
  /** The largest image taken in, uploaded or downloaded. */
  readonly maxImageBytes: number
  /** Sent to the photo sources. An operator can add a contact address, as Wikimedia's policy asks. */
  readonly userAgent: string
  readonly theMealDbKey: Option.Option<Redacted.Redacted>
}

/** Operator details shown on the public `/privacy` and `/terms` pages. */
export interface LegalSettings {
  readonly operatorName: string
  readonly contactEmail: Option.Option<string>
}

export interface ApiSettingsShape {
  /** The app's own origin, such as `https://refood.example`, used for the `Origin` check and for links. */
  readonly origin: string
  readonly port: number
  readonly host: string
  readonly oidc: OidcSettings
  readonly sessionLifetime: Duration.Duration
  readonly inviteLifetime: Duration.Duration
  /** The built web app (`vite build` output) to serve beside the api; none in development and tests. */
  readonly webDir: Option.Option<string>
  readonly media: MediaSettings
  /** Behind a reverse proxy: take the caller's address, for rate limits, from `X-Forwarded-For`. */
  readonly trustProxy: boolean
  readonly legal: LegalSettings
}

/** The api's settings, read from the environment once at start. */
export class ApiSettings extends Context.Service<ApiSettings, ApiSettingsShape>()("@refood/api/ApiSettings") {
  static readonly config: Config.Config<ApiSettingsShape> = Config.all({
    publicUrl: secureUrl("PUBLIC_URL"),
    port: Config.Port("PORT").pipe(Config.withDefault(3000)),
    host: Config.String("HOST").pipe(Config.withDefault("0.0.0.0")),
    issuer: secureUrl("OIDC_ISSUER_URL"),
    clientId: Config.NonEmptyString("OIDC_CLIENT_ID"),
    clientSecret: Config.Redacted("OIDC_CLIENT_SECRET"),
    redirectUrl: Config.option(secureUrl("OIDC_REDIRECT_URL")),
    sessionLifetime: Config.Duration("SESSION_LIFETIME").pipe(Config.withDefault(Duration.days(14))),
    inviteLifetime: Config.Duration("INVITE_LIFETIME").pipe(Config.withDefault(defaultInviteLifetime)),
    webDir: Config.option(Config.NonEmptyString("REFOOD_WEB_DIR")),
    mediaRoot: Config.schema(AbsolutePath, "REFOOD_MEDIA_DIR").pipe(Config.withDefault("/data/media")),
    maxImageBytes: Config.schema(ImageBytes, "MEDIA_MAX_IMAGE_BYTES").pipe(Config.withDefault(10 * 1024 * 1024)),
    userAgent: Config.NonEmptyString("PHOTO_SEARCH_USER_AGENT").pipe(Config.withDefault("refood-photo-finder/1.0")),
    theMealDbKey: Config.option(Config.Redacted("THEMEALDB_API_KEY")),
    trustProxy: Config.Boolean("TRUST_PROXY").pipe(Config.withDefault(false)),
    operatorName: Config.NonEmptyString("REFOOD_OPERATOR_NAME").pipe(Config.withDefault("refood host")),
    contactEmail: Config.option(Config.NonEmptyString("REFOOD_CONTACT_EMAIL"))
  }).pipe(
    Config.map((values) => ({
      origin: values.publicUrl.origin,
      port: values.port,
      host: values.host,
      oidc: {
        // Discovery documents name the issuer without a trailing slash unless it has a path.
        issuer: values.issuer.href.replace(/\/$/u, ""),
        clientId: values.clientId,
        clientSecret: values.clientSecret,
        redirectUrl: Option.match(values.redirectUrl, {
          onNone: () => new URL("/auth/callback", values.publicUrl).href,
          onSome: (url) => url.href
        })
      },
      sessionLifetime: values.sessionLifetime,
      inviteLifetime: values.inviteLifetime,
      webDir: values.webDir,
      media: {
        root: values.mediaRoot,
        maxImageBytes: values.maxImageBytes,
        userAgent: values.userAgent,
        theMealDbKey: values.theMealDbKey
      },
      trustProxy: values.trustProxy,
      legal: {
        operatorName: values.operatorName,
        contactEmail: values.contactEmail
      }
    }))
  )

  static readonly layer = Layer.effect(ApiSettings, ApiSettings.config)
}
