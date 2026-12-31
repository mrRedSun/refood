import { Duration, Effect, Layer, Logger, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpRouter, HttpServer } from "effect/http"
import { AppRoutes } from "../../src/App.ts"
import { OidcClient } from "../../src/oidc/OidcClient.ts"
import { ApiSettings, type ApiSettingsShape } from "../../src/Settings.ts"
import { fakeFetcher, fakeMcpRepository, type TestDocument } from "./FakeMcp.ts"
import { type FakeState, fakeRepositories } from "./Fakes.ts"

export const appOrigin = "https://refood.test"

export const testSettings = (issuer: string): ApiSettingsShape => ({
  origin: appOrigin,
  port: 0,
  host: "127.0.0.1",
  oidc: {
    issuer,
    clientId: "refood-test",
    clientSecret: Redacted.make("test-client-secret"),
    redirectUrl: `${appOrigin}/auth/callback`
  },
  sessionLifetime: Duration.days(14),
  inviteLifetime: Duration.hours(72),
  trustProxy: false
})

/** An OIDC client that is never reached: endpoint tests start with a session. */
export const UnusedOidc = Layer.succeed(
  OidcClient,
  OidcClient.of({
    metadata: Effect.die(new Error("The provider is not part of this test")),
    exchange: () => Effect.die(new Error("The provider is not part of this test"))
  })
)

const captureLogs = (lines: string[]) =>
  Logger.layer([
    Logger.make((options) => {
      lines.push(Logger.formatJson.log(options))
    })
  ])

export interface RequestOptions {
  readonly session?: string
  readonly cookies?: Readonly<Record<string, string>>
  readonly origin?: string | null
  readonly json?: unknown
  readonly form?: Readonly<Record<string, string>>
  readonly acceptLanguage?: string
  readonly headers?: Readonly<Record<string, string>>
}

/**
 * The whole app, routes and middleware, over the fake repositories, called in process through a
 * web handler. `origin` defaults to the app's own; pass `null` to send none.
 */
export const makeTestApp = (
  state: FakeState,
  oidc: Layer.Layer<OidcClient> = UnusedOidc,
  issuer = "https://auth.test",
  /** Given, the request logger runs and every log line is pushed here as text. */
  logLines?: string[],
  documents: ReadonlyMap<string, TestDocument> = new Map()
) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      fakeRepositories(state),
      fakeMcpRepository(),
      fakeFetcher(documents),
      oidc,
      SecureRandom.layerWebCrypto,
      Layer.succeed(ApiSettings, testSettings(issuer)),
      HttpServer.layerServices
    )
    const { handler, dispose } = HttpRouter.toWebHandler(
      AppRoutes.pipe(
        Layer.provide(services),
        // Merged, not only provided, so that request fibers log here too.
        Layer.provideMerge(logLines === undefined ? Layer.empty : captureLogs(logLines))
      ),
      {
        disableLogger: logLines === undefined
      }
    )
    yield* Effect.addFinalizer(() => Effect.promise(dispose))

    const request = (method: string, path: string, options: RequestOptions = {}) =>
      Effect.promise(() => {
        const headers = new Headers({ ...options.headers })
        const cookies = {
          ...options.cookies,
          ...(options.session === undefined ? {} : { "__Host-refood_session": options.session })
        }
        const cookieHeader = Object.entries(cookies)
          .map(([name, value]) => `${name}=${value}`)
          .join("; ")
        if (cookieHeader !== "") {
          headers.set("cookie", cookieHeader)
        }
        const origin = options.origin === undefined ? appOrigin : options.origin
        if (origin !== null) {
          headers.set("origin", origin)
        }
        if (options.acceptLanguage !== undefined) {
          headers.set("accept-language", options.acceptLanguage)
        }
        let body: string | null = null
        if (options.json !== undefined) {
          headers.set("content-type", "application/json")
          body = JSON.stringify(options.json)
        }
        if (options.form !== undefined) {
          headers.set("content-type", "application/x-www-form-urlencoded")
          body = new URLSearchParams({ ...options.form }).toString()
        }
        return handler(new Request(new URL(path, appOrigin), { method, headers, body, redirect: "manual" }))
      })

    return { request }
  })

/** The value a response sets for a cookie, if it sets one. */
export const setCookie = (response: Response, name: string): string | undefined =>
  response.headers
    .getSetCookie()
    .map((header) => header.split(";")[0] ?? "")
    .find((pair) => pair.startsWith(`${name}=`))
    ?.slice(name.length + 1)

/** The attributes of a cookie a response sets, lower-cased. */
export const cookieAttributes = (response: Response, name: string): string[] =>
  (response.headers.getSetCookie().find((header) => header.startsWith(`${name}=`)) ?? "")
    .split(";")
    .slice(1)
    .map((part) => part.trim().toLowerCase())
