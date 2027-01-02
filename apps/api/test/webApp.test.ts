import { NodeHttpServer, NodeServices } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { HouseholdData } from "@refood/mcp-server"
import { Effect, Exit, FileSystem, Layer, Option, Path } from "effect"
import { SecureRandom } from "effect/crypto"
import { HttpRouter } from "effect/http"
import { AppRoutes } from "../src/App.ts"
import { cacheControlFor, isSafePath, isServerPath, webAppContentSecurityPolicy } from "../src/http/WebApp.ts"
import { Faults } from "../src/health/Faults.ts"
import { Probes } from "../src/health/Probes.ts"
import { ApiSettings } from "../src/Settings.ts"
import { fakeFetcher, fakeMcpRepository } from "./support/FakeMcp.ts"
import { emptyState, fakeRepositories } from "./support/Fakes.ts"
import {
  appOrigin,
  testSettings,
  UnusedChefModel,
  UnusedPush,
  UnusedDishPhotos,
  UnusedMedia,
  UnusedOidc,
  UnusedPlanning,
  UnusedFoods,
  UnusedRecipes,
  UnusedTranslations
} from "./support/TestApp.ts"
import { TestTools, UnusedChat, UnusedImports } from "./support/Unused.ts"

const indexHtml =
  '<!doctype html><html><head><script type="module" src="/assets/index-a1b2c3.js"></script></head></html>'
const script = "console.log('refood')"
const secret = "outside the bundle"

/** A bundle as `vite build` lays it out, in a temporary directory, with a file beside it that must stay unreachable. */
const writeBundle = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const parent = yield* fs.makeTempDirectoryScoped()
  const root = path.join(parent, "web")
  yield* fs.makeDirectory(path.join(root, "assets"), { recursive: true })
  yield* fs.writeFileString(path.join(root, "index.html"), indexHtml)
  yield* fs.writeFileString(path.join(root, "assets", "index-a1b2c3.js"), script)
  yield* fs.writeFileString(path.join(root, "assets", "index-d4e5f6.css"), "body{margin:0}")
  yield* fs.writeFileString(path.join(root, "manifest.webmanifest"), "{}")
  yield* fs.writeFileString(path.join(root, "icon.svg"), "<svg xmlns='http://www.w3.org/2000/svg'/>")
  yield* fs.writeFileString(path.join(root, "icon-192.png"), "png")
  yield* fs.writeFileString(path.join(parent, "secret.txt"), secret)
  return root
})

/** The whole app with `REFOOD_WEB_DIR` set, over fake repositories and the real file system. */
const appServing = (webDir: string) =>
  Effect.gen(function* () {
    const services = Layer.mergeAll(
      fakeRepositories(emptyState()),
      fakeMcpRepository(),
      fakeFetcher(new Map()),
      UnusedOidc,
      UnusedRecipes,
      UnusedTranslations,
      UnusedPlanning,
      UnusedFoods,
      UnusedChefModel,
      UnusedPush,
      Layer.succeed(HouseholdData, { forScope: () => Effect.die("no Household data in api tests") }),
      UnusedChat,
      UnusedImports,
      UnusedMedia,
      UnusedDishPhotos,
      SecureRandom.layerWebCrypto,
      Layer.succeed(ApiSettings, { ...testSettings("https://auth.test"), webDir: Option.some(webDir) }),
      NodeHttpServer.layerHttpServices,
      Faults.layer,
      Layer.succeed(Probes, [])
    )
    const tooled = Layer.provideMerge(TestTools, services)
    const { handler, dispose } = HttpRouter.toWebHandler(AppRoutes.pipe(Layer.provide(tooled)), {
      disableLogger: true
    })
    yield* Effect.addFinalizer(() => Effect.promise(dispose))
    return (path: string, headers: Readonly<Record<string, string>> = {}) =>
      Effect.promise(() => handler(new Request(new URL(path, appOrigin), { headers, redirect: "manual" })))
  })

const text = (response: Response) => Effect.promise(() => response.text())

describe("apps/api web app", () => {
  it("keeps the server's paths for the server", () => {
    for (const path of [
      "/api",
      "/api/auth/me",
      "/health",
      "/auth/sign-in",
      "/invite/x",
      "/telegram",
      "/telegram/link/x",
      "/mcp",
      "/oauth/token"
    ]) {
      assert.isTrue(isServerPath(path), path)
    }
    for (const path of ["/media/a.webp", "/.well-known/oauth-authorization-server", "/healthz", "/privacy", "/terms"]) {
      assert.isTrue(isServerPath(path), path)
    }
    for (const path of ["/", "/chat", "/recipes/42", "/apiary", "/healthy", "/assets/index-a1b2c3.js"]) {
      assert.isFalse(isServerPath(path), path)
    }
  })

  it("refuses paths that leave the bundle, however they are encoded", () => {
    for (const path of [
      "/../secret.txt",
      "/..%2fsecret.txt",
      "/%2e%2e/secret.txt",
      "/a/%2E%2E/b",
      "/a%5cb",
      "/%00",
      "/%"
    ]) {
      assert.isFalse(isSafePath(path), path)
    }
    for (const path of ["/", "/index.html", "/assets/index-a1b2c3.js", "/recipes/borshch%20v2"]) {
      assert.isTrue(isSafePath(path), path)
    }
  })

  it("caches hashed assets for a year and revalidates everything else", () => {
    assert.strictEqual(cacheControlFor("/assets/index-a1b2c3.js"), "public, max-age=31536000, immutable")
    assert.strictEqual(cacheControlFor("/index.html"), "no-cache")
    assert.strictEqual(cacheControlFor("/manifest.webmanifest"), "no-cache")
  })

  it.live("serves index.html at / and for the app's own routes, uncached and with its policy", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      for (const path of ["/", "/index.html", "/chat", "/recipes/42?tab=steps", "/profile/household"]) {
        const response = yield* get(path)
        assert.strictEqual(response.status, 200, path)
        assert.strictEqual(yield* text(response), indexHtml, path)
        assert.strictEqual(response.headers.get("content-type"), "text/html; charset=utf-8", path)
        assert.strictEqual(response.headers.get("cache-control"), "no-cache", path)
        assert.strictEqual(response.headers.get("content-security-policy"), webAppContentSecurityPolicy, path)
        assert.strictEqual(response.headers.get("x-content-type-options"), "nosniff", path)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("serves files with their content types, and hashed assets with a long cache", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      const asset = yield* get("/assets/index-a1b2c3.js")
      assert.strictEqual(asset.status, 200)
      assert.strictEqual(yield* text(asset), script)
      assert.strictEqual(asset.headers.get("content-type"), "text/javascript; charset=utf-8")
      assert.strictEqual(asset.headers.get("cache-control"), "public, max-age=31536000, immutable")
      const long = "public, max-age=31536000, immutable"
      const files = [
        { path: "/assets/index-d4e5f6.css", type: "text/css; charset=utf-8", cache: long },
        { path: "/manifest.webmanifest", type: "application/manifest+json", cache: "no-cache" },
        { path: "/icon.svg", type: "image/svg+xml; charset=utf-8", cache: "no-cache" },
        { path: "/icon-192.png", type: "image/png", cache: "no-cache" }
      ]
      for (const file of files) {
        const response = yield* get(file.path)
        assert.strictEqual(response.status, 200, file.path)
        assert.strictEqual(response.headers.get("content-type"), file.type, file.path)
        assert.strictEqual(response.headers.get("cache-control"), file.cache, file.path)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("revalidates index.html with a 304 that keeps the app's policy", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      const first = yield* get("/")
      const etag = first.headers.get("etag")
      assert.isNotNull(etag)
      const again = yield* get("/", { "if-none-match": etag })
      assert.strictEqual(again.status, 304)
      assert.strictEqual(again.headers.get("content-security-policy"), webAppContentSecurityPolicy)
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("answers 404, never the app, under the server's paths and for a missing hashed asset", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      for (const path of [
        "/api/nothing",
        "/telegram/nothing",
        "/mcp/nothing",
        "/oauth/nothing",
        "/media/a/b",
        "/.well-known/x",
        "/healthz",
        "/privacy/nothing",
        "/terms/nothing"
      ]) {
        const response = yield* get(path)
        assert.strictEqual(response.status, 404, path)
        assert.notInclude(yield* text(response), "<html", path)
      }
      const stale = yield* get("/assets/index-000000.js")
      assert.strictEqual(stale.status, 404)
      assert.notInclude(yield* text(stale), "<html")
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("leaves the api's own routes to the api", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      const health = yield* get("/health")
      assert.strictEqual(health.status, 200)
      assert.deepStrictEqual(yield* Effect.promise((): Promise<unknown> => health.json()), {
        status: "ok",
        runningTurns: 0
      })
      const me = yield* get("/api/auth/me")
      assert.strictEqual(me.status, 401)
      for (const path of ["/privacy", "/terms"]) {
        const page = yield* get(path)
        assert.strictEqual(page.status, 200, path)
        assert.notStrictEqual(yield* text(page), indexHtml, path)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("never serves a file from outside the bundle", () =>
    Effect.gen(function* () {
      const get = yield* appServing(yield* writeBundle)
      for (const path of [
        "/..%2fsecret.txt",
        "/%2e%2e%2fsecret.txt",
        "/assets/..%2f..%2fsecret.txt",
        "/..%5csecret.txt"
      ]) {
        const response = yield* get(path)
        assert.strictEqual(response.status, 404, path)
        assert.notInclude(yield* text(response), secret, path)
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("refuses to start when the directory holds no bundle", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const empty = yield* fs.makeTempDirectoryScoped()
      const exit = yield* Effect.exit(
        Layer.build(
          AppRoutes.pipe(
            Layer.provide(HttpRouter.layer),
            Layer.provide(
              Layer.provideMerge(
                TestTools,
                Layer.mergeAll(
                  fakeRepositories(emptyState()),
                  fakeMcpRepository(),
                  fakeFetcher(new Map()),
                  UnusedOidc,
                  UnusedRecipes,
                  UnusedTranslations,
                  UnusedPlanning,
                  UnusedFoods,
                  UnusedChefModel,
                  UnusedPush,
                  Layer.succeed(HouseholdData, { forScope: () => Effect.die("no Household data in api tests") }),
                  UnusedChat,
                  UnusedImports,
                  UnusedMedia,
                  UnusedDishPhotos,
                  SecureRandom.layerWebCrypto,
                  Layer.succeed(ApiSettings, { ...testSettings("https://auth.test"), webDir: Option.some(empty) }),
                  NodeHttpServer.layerHttpServices,
                  Faults.layer,
                  Layer.succeed(Probes, [])
                )
              )
            )
          )
        )
      )
      assert.isTrue(Exit.isFailure(exit))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )
})
