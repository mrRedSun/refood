import { ChefEngineSettings } from "@refood/agent"
import {
  ChatPhotoRepository,
  ChefModelRepository,
  CookingTimerRepository,
  FoodCorrectionStore,
  FoodEstimateStore,
  PhotoLookupStore,
  PushSubscriptionRepository
} from "@refood/db"
import { DishPhotos, KnownFoods, ProductMatcher, PushAvailability, referenceFoods } from "@refood/domain"
import { GuardedFetch, PhotoSearch } from "@refood/importer"
import { HouseholdData, PlanningAccess } from "@refood/mcp-server"
import type { SilpoClient } from "@refood/silpo"
import { type Config, Duration, Effect, Layer, Logger, Option, Redacted } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpRouter, HttpServer } from "effect/http"
import { AppRoutes } from "../../src/App.ts"
import { Faults } from "../../src/health/Faults.ts"
import { Probes } from "../../src/health/Probes.ts"
import { RecipeAccess } from "../../src/http/RecipeHandlers.ts"
import { MediaAccess } from "../../src/media/MediaAccess.ts"
import { MediaStore } from "@refood/mcp-server"
import { RecipeTranslations } from "../../src/RecipeTranslations.ts"
import { TranslationLimiter } from "../../src/TranslationLimiter.ts"
import { OidcClient } from "../../src/oidc/OidcClient.ts"
import { ApiSettings, type ApiSettingsShape, type LegalSettings } from "../../src/Settings.ts"
import { AnswersSeen } from "../../src/push/AnswersSeen.ts"
import { PushSender } from "../../src/push/PushSender.ts"
import { TimersRung } from "../../src/push/TimersRung.ts"
import { SilpoDisabled } from "../../src/Silpo.ts"
import type { SilpoAccounts } from "../../src/SilpoAccounts.ts"
import { fakeFetcher, fakeMcpRepository, type TestDocument } from "./FakeMcp.ts"
import { type FakeState, fakeRepositories } from "./Fakes.ts"
import { TestTools, UnusedChat, UnusedImports } from "./Unused.ts"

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
  webDir: Option.none(),
  media: {
    root: "/nonexistent",
    maxImageBytes: 64 * 1024,
    userAgent: "refood-test",
    theMealDbKey: Option.none(),
    openverse: Option.none(),
    pixabayKey: Option.none()
  },
  trustProxy: false,
  legal: {
    operatorName: "refood host",
    contactEmail: Option.none()
  },
  pushPrivateKey: Option.none()
})

/** An OIDC client that is never reached: endpoint tests start with a session. */
export const UnusedOidc = Layer.succeed(
  OidcClient,
  OidcClient.of({
    metadata: Effect.die(new Error("The provider is not part of this test")),
    exchange: () => Effect.die(new Error("The provider is not part of this test"))
  })
)

export const captureLogs = (lines: string[]) =>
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
  /** A raw body, sent as `application/octet-stream`. */
  readonly bytes?: Uint8Array
  readonly form?: Readonly<Record<string, string>>
  readonly acceptLanguage?: string
  readonly headers?: Readonly<Record<string, string>>
}

/** Recipes that are never reached: most endpoint tests are about other groups. */
export const UnusedRecipes = Layer.succeed(
  RecipeAccess,
  RecipeAccess.of({ forScope: () => Effect.die(new Error("Recipes are not part of this test")) })
)

/** Translations that are never reached. */
export const UnusedTranslations = Layer.succeed(
  RecipeTranslations,
  RecipeTranslations.of({
    read: () => Effect.die(new Error("Translations are not part of this test")),
    evict: () => Effect.die(new Error("Translations are not part of this test"))
  })
)

const unused = () => Effect.die(new Error("Media is not part of this test"))

/** Chat photos that are never reached; `e2e/chatPhotos.test.ts` runs them against Postgres. */
export const UnusedChatPhotos = Layer.succeed(ChatPhotoRepository, {
  add: unused,
  visibleTo: unused,
  removeOfThread: unused,
  expire: unused(),
  all: unused()
})

/** Images that are never reached. */
export const UnusedMedia = Layer.mergeAll(
  Layer.succeed(MediaAccess, { forScope: unused }),
  Layer.succeed(MediaStore, {
    save: unused,
    read: unused,
    remove: unused,
    saveAvatar: unused,
    readAvatar: unused,
    removeAvatar: unused,
    avatars: unused(),
    saveChatPhoto: unused,
    readChatPhoto: unused,
    removeChatPhoto: unused,
    chatPhotos: unused()
  }),
  UnusedChatPhotos,
  Layer.succeed(PhotoSearch, { find: unused, resolve: unused, preview: unused, download: unused })
)

/** Dish photos found by themselves, never reached here; `e2e/recipePhotos.test.ts` runs them. */
export const UnusedDishPhotos = Layer.mergeAll(
  Layer.succeed(DishPhotos, { find: unused }),
  Layer.succeed(PhotoLookupStore, {
    open: unused,
    settle: unused,
    rest: unused,
    heldFor: unused,
    postpone: unused,
    claim: unused,
    wanted: unused,
    shownPhotos: unused,
    deliver: unused,
    give: unused
  })
)

const noMatching = () => Effect.die(new Error("Matching is not part of this test"))

/** Planning that is never reached; `planning.test.ts` runs it against Postgres. */
/** No food has an estimate, and nothing asks for the store's other calls. */
export const UnusedFoods = Layer.mergeAll(
  Layer.succeed(KnownFoods, { forLines: () => Effect.succeed(referenceFoods) }),
  Layer.succeed(FoodEstimateStore, {
    visibleTo: () => Effect.succeed([]),
    everyUse: Effect.succeed([]),
    answered: () => Effect.succeed([]),
    settled: () => Effect.die("The background job is not part of this test"),
    keep: () => Effect.die("The background job is not part of this test"),
    refuse: () => Effect.die("The background job is not part of this test"),
    allow: () => Effect.die("The background job is not part of this test"),
    used: () => Effect.die("The background job is not part of this test")
  }),
  Layer.succeed(FoodCorrectionStore, {
    of: () => Effect.succeed([]),
    correct: () => Effect.die("Corrections are not part of this test"),
    reset: () => Effect.die("Corrections are not part of this test"),
    everywhere: Effect.succeed([])
  })
)

// `e2e/chefModel.test.ts` runs the model settings against Postgres.
export const UnusedChefModel = Layer.mergeAll(
  ChefEngineSettings.openCode,
  Layer.succeed(ChefModelRepository, {
    chosen: Effect.die(new Error("The chef model is not part of this test")),
    choose: () => Effect.die(new Error("The chef model is not part of this test"))
  })
)

/** Notifications as without a key: off. `e2e/push.test.ts` runs them against Postgres. */
export const UnusedPush = Layer.mergeAll(
  AnswersSeen.layer,
  TimersRung.layer,
  Layer.succeed(CookingTimerRepository, {
    report: () => Effect.die("Notifications are not part of this test"),
    takeEnded: () => Effect.succeed([])
  }),
  Layer.succeed(PushSender, { availability: PushAvailability.cases.Off.make({}), send: () => Effect.void }),
  Layer.succeed(PushSubscriptionRepository, {
    put: () => Effect.die("Notifications are not part of this test"),
    remove: () => Effect.die("Notifications are not part of this test"),
    removeEndpoint: () => Effect.die("Notifications are not part of this test"),
    of: () => Effect.succeed([])
  })
)

export const UnusedPlanning = Layer.mergeAll(
  Layer.succeed(
    PlanningAccess,
    PlanningAccess.of({ forScope: () => Effect.die(new Error("Planning is not part of this test")) })
  ),
  SilpoDisabled,
  Layer.succeed(ProductMatcher, { searches: noMatching, judge: noMatching }),
  TranslationLimiter.layer
)

const testServices = (
  state: FakeState,
  oidc: Layer.Layer<OidcClient>,
  issuer: string,
  recipes: Layer.Layer<RecipeAccess>,
  translations: Layer.Layer<RecipeTranslations>,
  planning: Layer.Layer<PlanningAccess | SilpoClient | SilpoAccounts | ProductMatcher | TranslationLimiter>,
  media: Layer.Layer<MediaAccess | MediaStore | ChatPhotoRepository | PhotoSearch, Config.ConfigError>,
  fetcher: Layer.Layer<GuardedFetch, Config.ConfigError>,
  legal?: LegalSettings
) => {
  const services = Layer.mergeAll(
    fakeRepositories(state),
    fakeMcpRepository(),
    fetcher,
    oidc,
    recipes,
    translations,
    planning,
    // The api's tests reach /mcp's authorization and tool list, never a Household's data.
    Layer.succeed(HouseholdData, { forScope: () => Effect.die("no Household data in api tests") }),
    UnusedChat,
    UnusedImports,
    media,
    UnusedDishPhotos,
    SecureRandom.layerWebCrypto,
    Layer.succeed(ApiSettings, { ...testSettings(issuer), ...(legal === undefined ? {} : { legal }) }),
    HttpServer.layerServices,
    Faults.layer,
    Layer.succeed(Probes, []),
    UnusedFoods,
    UnusedChefModel,
    UnusedPush
  )
  return Layer.provideMerge(TestTools, services)
}

/** Everything the app's routes need, whether faked or on Postgres. */
export type TestServices = Layer.Success<ReturnType<typeof testServices>>

/**
 * The whole app, routes and middleware, over the fake repositories, called in process through a
 * web handler. `origin` defaults to the app's own; pass `null` to send none.
 */
export const makeTestApp = (
  state: FakeState,
  oidc: Layer.Layer<OidcClient> = UnusedOidc,
  issuer = "https://auth.test",
  options: {
    readonly recipes?: Layer.Layer<RecipeAccess>
    readonly translations?: Layer.Layer<RecipeTranslations>
    readonly planning?: Layer.Layer<PlanningAccess | SilpoClient | SilpoAccounts | ProductMatcher | TranslationLimiter>
    readonly media?: Layer.Layer<MediaAccess | MediaStore | ChatPhotoRepository | PhotoSearch, Config.ConfigError>
    /** Given, the request logger runs and every log line is pushed here as text. */
    readonly logLines?: string[]
    /** Client metadata documents the guarded fetcher serves, keyed by URL. */
    readonly documents?: ReadonlyMap<string, TestDocument>
    /** The guarded fetcher; by default one that serves `documents`. */
    readonly fetcher?: Layer.Layer<GuardedFetch, Config.ConfigError>
    /** Operator details shown on `/privacy` and `/terms`. */
    readonly legal?: LegalSettings
  } = {}
) =>
  serve(
    testServices(
      state,
      oidc,
      issuer,
      options.recipes ?? UnusedRecipes,
      options.translations ?? UnusedTranslations,
      options.planning ?? UnusedPlanning,
      options.media ?? UnusedMedia,
      options.fetcher ?? fakeFetcher(options.documents ?? new Map()),
      options.legal
    ),
    options.logLines
  )

/** The app's routes over the given services, called in process. */
export const serve = <E>(services: Layer.Layer<TestServices, E>, logLines?: string[]) =>
  Effect.gen(function* () {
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
