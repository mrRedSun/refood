import { GuardedFetch, PhotoSearch } from "@refood/importer"
import { Duration, Effect, Layer, Option, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpRouter, HttpServer } from "effect/http"
import { AppRoutes } from "../../src/App.ts"
import { RecipeAccess } from "../../src/http/RecipeHandlers.ts"
import { MediaAccess } from "../../src/media/MediaAccess.ts"
import { MediaStore } from "../../src/media/MediaStore.ts"
import { OidcClient } from "../../src/oidc/OidcClient.ts"
import { ApiSettings, type ApiSettingsShape } from "../../src/Settings.ts"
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
  media: {
    root: "/nonexistent",
    maxImageBytes: 64 * 1024,
    userAgent: "refood-test",
    theMealDbKey: Option.none()
  }
})

/** An OIDC client that is never reached: endpoint tests start with a session. */
export const UnusedOidc = Layer.succeed(
  OidcClient,
  OidcClient.of({
    metadata: Effect.die(new Error("The provider is not part of this test")),
    exchange: () => Effect.die(new Error("The provider is not part of this test"))
  })
)

export interface RequestOptions {
  readonly session?: string
  readonly cookies?: Readonly<Record<string, string>>
  readonly origin?: string | null
  readonly json?: unknown
  /** A raw body, sent as `application/octet-stream`. */
  readonly bytes?: Uint8Array
  readonly headers?: Readonly<Record<string, string>>
  readonly form?: Readonly<Record<string, string>>
  readonly acceptLanguage?: string
}

/**
 * The whole app, routes and middleware, over the fake repositories, called in process through a
 * web handler. `origin` defaults to the app's own; pass `null` to send none.
 */
/** Recipes that are never reached: most endpoint tests are about other groups. */
export const UnusedRecipes = Layer.succeed(
  RecipeAccess,
  RecipeAccess.of({ forScope: () => Effect.die(new Error("Recipes are not part of this test")) })
)

const unused = () => Effect.die(new Error("Media is not part of this test"))

/** Images that are never reached. */
export const UnusedMedia = Layer.mergeAll(
  Layer.succeed(MediaAccess, { forScope: unused }),
  Layer.succeed(MediaStore, { save: unused, read: unused, remove: unused }),
  Layer.succeed(PhotoSearch, { find: unused, resolve: unused, download: unused }),
  Layer.succeed(GuardedFetch, { get: unused })
)

export const makeTestApp = (
  state: FakeState,
  oidc: Layer.Layer<OidcClient> = UnusedOidc,
  issuer = "https://auth.test",
  recipes: Layer.Layer<RecipeAccess> = UnusedRecipes,
  media: Layer.Layer<MediaAccess | MediaStore | PhotoSearch | GuardedFetch> = UnusedMedia
) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      fakeRepositories(state),
      oidc,
      recipes,
      media,
      SecureRandom.layerWebCrypto,
      Layer.succeed(ApiSettings, testSettings(issuer)),
      HttpServer.layerServices
    )
    const { handler, dispose } = HttpRouter.toWebHandler(AppRoutes.pipe(Layer.provide(services)), {
      disableLogger: true
    })
    yield* Effect.addFinalizer(() => Effect.promise(dispose))

    const request = (method: string, path: string, options: RequestOptions = {}) =>
      Effect.promise(() => {
        const headers = new Headers()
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
        for (const [name, value] of Object.entries(options.headers ?? {})) {
          headers.set(name, value)
        }
        let body: string | Uint8Array<ArrayBuffer> | null = null
        if (options.bytes !== undefined) {
          headers.set("content-type", "application/octet-stream")
          body = new Uint8Array(options.bytes)
        }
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
