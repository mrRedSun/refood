import { NodeFileSystem } from "@effect/platform-node"
import { ConfigProvider, Context, Duration, Effect, FileSystem, Layer, Option, Redacted, References } from "effect"
import { HttpServer } from "effect/http"
import { makeServer } from "../../../src/App.ts"
import { ApiSettings, type ApiSettingsShape } from "../../../src/Settings.ts"
import { makeIssuer, testClient } from "../../support/FakeIssuer.ts"
import { makeBrowser } from "./Browser.ts"
import { freshDatabase } from "./Database.ts"
import { loopbackOnly } from "./Network.ts"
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

const settingsFor = (issuer: string, mediaRoot: string): ApiSettingsShape => ({
  origin: appOrigin,
  port: 0,
  host: "127.0.0.1",
  oidc: {
    issuer,
    clientId: testClient.id,
    clientSecret: Redacted.make(testClient.secret),
    redirectUrl: `${appOrigin}/auth/callback`
  },
  sessionLifetime: Duration.days(14),
  inviteLifetime: Duration.days(7),
  trustProxy: false,
  media: { root: mediaRoot, maxImageBytes: 10 * 1024 * 1024, userAgent: "refood-e2e", theMealDbKey: Option.none() }
})

/**
 * The api as `makeServer` composes it for main.ts, on an ephemeral port: Postgres in a new
 * database that the app migrates as it starts, OIDC against the in-process test issuer, and the
 * scripted model in place of the provider. Only the settings and the model differ from
 * production; the rest of the configuration comes from a provider that holds just what it needs,
 * so nothing from the developer's environment leaks in, plus `config` (Silpo's settings, say).
 * Images go to a temporary directory, and `fetch` reaches loopback only (`outbound` lists what it
 * refused). The server stops, gracefully, when the scope closes, and the database is dropped after
 * it.
 */
export const startAppWith = (config: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const network = yield* loopbackOnly
    const mediaRoot = yield* Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      return yield* fs.makeTempDirectoryScoped({ prefix: "refood-e2e-media-" })
    }).pipe(Effect.provide(NodeFileSystem.layer), Effect.orDie)
    const databaseUrl = yield* freshDatabase
    const issuer = yield* makeIssuer
    const model = yield* scriptedModel(ukrainian)
    const server = makeServer({
      settings: Layer.succeed(ApiSettings, settingsFor(issuer.issuer(), mediaRoot)),
      model: model.layer
    }).pipe(
      Layer.provide(
        ConfigProvider.layer(
          ConfigProvider.fromUnknown({ ...config, DATABASE_URL: databaseUrl, MODEL_API_KEY: "e2e-placeholder" })
        )
      ),
      // Each request's access log stays out of the test output; warnings still show.
      Layer.provide(Layer.succeed(References.MinimumLogLevel, "Warn"))
    )
    const context = yield* Layer.build(server)
    const address = HttpServer.formatAddress(Context.get(context, HttpServer.HttpServer).address)
    const browser = () => makeBrowser({ appOrigin, appAddress: address, issuer: issuer.issuer() })
    return { address, issuer, model, browser, mediaRoot, outbound: network.outbound }
  })

/** The api with only the settings it cannot start without. */
export const startApp = startAppWith({})
