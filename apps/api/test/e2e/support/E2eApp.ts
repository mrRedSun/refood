import { NodeFileSystem } from "@effect/platform-node"
import { ConfigProvider, Context, Duration, Effect, FileSystem, Layer, Option, Redacted, References } from "effect"
import { HttpClient, HttpClientResponse, HttpServer } from "effect/http"
import { makeServer } from "../../../src/App.ts"
import { ApiSettings, type ApiSettingsShape } from "../../../src/Settings.ts"
import { makeIssuer, testClient } from "../../support/FakeIssuer.ts"
import { fakeFetcher, type TestDocument } from "../../support/FakeMcp.ts"
import { makeBrowser } from "./Browser.ts"
import { freshDatabase } from "./Database.ts"
import { scriptedModel } from "./ScriptedModel.ts"

/** The app's public origin. It is never resolved: the test browser sends it to the real socket. */
export const appOrigin = "https://refood.test"

/** What the scripted model knows how to say in Ukrainian. */
export const ukrainian: Readonly<Record<string, string>> = {
  "Beet salad": "Салат з буряка",
  "Beet salad with dill": "Салат з буряка з кропом",
  Beetroot: "Буряк",
  Dill: "Кріп",
  "Boil the beetroot.": "Зварити буряк.",
  "Grate it and add the dill.": "Натерти його й додати кріп."
}

const settingsFor = (
  issuer: string,
  mediaRoot: string,
  pushPrivateKey: Option.Option<Redacted.Redacted>,
  served: AppOptions["served"]
): ApiSettingsShape => ({
  origin: served?.origin ?? appOrigin,
  port: served?.port ?? 0,
  host: "127.0.0.1",
  oidc: {
    issuer,
    clientId: testClient.id,
    clientSecret: Redacted.make(testClient.secret),
    redirectUrl: `${served?.origin ?? appOrigin}/auth/callback`
  },
  sessionLifetime: Duration.days(14),
  inviteLifetime: Duration.days(7),
  webDir: Option.fromNullishOr(served?.webDir),
  media: {
    root: mediaRoot,
    maxImageBytes: 64 * 1024,
    userAgent: "refood-e2e",
    theMealDbKey: Option.none(),
    openverse: Option.none(),
    pixabayKey: Option.none()
  },
  trustProxy: false,
  legal: {
    operatorName: "refood host",
    contactEmail: Option.none()
  },
  pushPrivateKey
})

export interface AppOptions {
  /** An empty database that outlives the app. Without one, the app gets its own. */
  readonly databaseUrl?: string
  /** Pages the guarded fetcher finds, by URL. Every other link is unreachable. */
  readonly documents?: ReadonlyMap<string, TestDocument>
  /** Configuration beyond the database and the model, such as `SILPO_*`. */
  readonly config?: Readonly<Record<string, string>>
  /** Silpo's authorization server; without one, asking Silpo anything is a defect. */
  readonly silpoHttp?: Layer.Layer<HttpClient.HttpClient>
  /** The key and the push services; without them the app sends no notifications. */
  readonly push?: { readonly privateKey: string; readonly http: Layer.Layer<HttpClient.HttpClient> }
  /**
   * For a real browser: the app on `http://localhost` at a port of its own, serving the built web
   * app from `webDir`. Without it, the app sits behind `appOrigin` for the test browser.
   */
  readonly served?: { readonly origin: string; readonly port: number; readonly webDir: string }
}

const NoSilpo = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die(new Error("Silpo is not part of this suite")))
)

/** Shorter than in production, so a suite that waits for silence does not wait long. */
export const seenWithin = Duration.seconds(1)

/** As above, for the browsers that rang a timer. */
export const rangWithin = Duration.seconds(1)

const NoPush = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die(new Error("Push services are not part of this suite")))
)

/** The model and sign-in providers answer every health probe. */
const AnsweredProbes = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request) => Effect.succeed(HttpClientResponse.fromWeb(request, new Response(null, { status: 200 }))))
)

/** Every photo source is out of reach, so a suggestion's card has no photo. */
const NoPhotoSources = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die(new Error("Photo sources are not part of this suite")))
)

/**
 * The api as `makeServer` composes it for main.ts, on an ephemeral port: Postgres in a new
 * database that the app migrates as it starts, OIDC against the in-process test issuer, and the
 * scripted model in place of the provider. Only the settings, the model and the ways out to the
 * internet (the fetcher, Silpo's HTTP client, the photo sources and the push services) differ from production; the rest of the configuration comes from a provider that holds just what it needs,
 * so nothing from the developer's environment leaks in. The server stops, gracefully, when the
 * scope closes, and the database is dropped after it.
 */
export const startApp = Effect.fnUntraced(function* (options: AppOptions = {}) {
  const databaseUrl = options.databaseUrl ?? (yield* freshDatabase)
  const issuer = yield* makeIssuer
  const model = yield* scriptedModel(ukrainian)
  const mediaRoot = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
    fs.makeTempDirectoryScoped({ prefix: "refood-e2e-media-" })
  ).pipe(Effect.provide(NodeFileSystem.layer))
  const server = makeServer({
    settings: Layer.succeed(
      ApiSettings,
      settingsFor(
        issuer.issuer(),
        mediaRoot,
        Option.map(Option.fromUndefinedOr(options.push), ({ privateKey }) => Redacted.make(privateKey)),
        options.served
      )
    ),
    model: model.layer,
    fetcher: fakeFetcher(options.documents ?? new Map()),
    silpoHttp: options.silpoHttp ?? NoSilpo,
    photoHttp: NoPhotoSources,
    probeHttp: AnsweredProbes,
    pushHttp: options.push?.http ?? NoPush,
    seenWithin,
    rangWithin
  }).pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ ...options.config, DATABASE_URL: databaseUrl, MODEL_API_KEY: "e2e-placeholder" })
      )
    ),
    // Each request's access log stays out of the test output; warnings still show.
    Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn"))
  )
  const context = yield* Layer.build(server)
  const address = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)
  const browser = () => makeBrowser({ appOrigin, appAddress: address, issuer: issuer.issuer() })
  return { address, issuer, model, browser, mediaRoot, databaseUrl }
})
