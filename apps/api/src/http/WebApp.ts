import { Data, Effect, FileSystem, Layer, Option, Path } from "effect"
import {
  HttpRouter,
  HttpServerError,
  HttpServerRequest,
  HttpServerRespondable,
  HttpServerResponse,
  HttpStaticServer
} from "effect/http"
import { ApiSettings } from "../Settings.ts"

/**
 * Paths the server answers itself, now or once their tickets land: the HttpApi contract, the
 * health check, the api's own pages and the Silpo callback, MCP and its OAuth server, stored media, and well-known
 * documents. The web app never answers under them, not even with its `index.html`, so a missing
 * endpoint is a 404 and not a page.
 */
export const serverPathPrefixes = [
  "/api",
  "/health",
  "/healthz",
  "/auth",
  "/invite",
  "/telegram",
  "/silpo",
  "/mcp",
  "/oauth",
  "/media",
  "/.well-known",
  "/privacy",
  "/terms"
] as const

/** Where `vite build` puts the files whose names carry a content hash. */
const hashedAssetPrefix = "/assets/"

const hasPrefix = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

/** Whether a path belongs to the server rather than the web app. */
export const isServerPath = (pathname: string): boolean =>
  serverPathPrefixes.some((prefix) => hasPrefix(pathname, prefix))

/**
 * Whether a decoded path stays inside the bundle: no `.` or `..` segment, no backslash and no NUL,
 * whatever encoding they arrived in. `HttpStaticServer` checks again against the directory itself.
 */
export const isSafePath = (pathname: string): boolean => {
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return false
  }
  return (
    !decoded.includes("\\") &&
    !decoded.includes("\u0000") &&
    decoded.split("/").every((segment) => segment !== "." && segment !== "..")
  )
}

/**
 * Hashed assets never change under their name, so browsers keep them for a year. Everything else,
 * `index.html` above all, is revalidated on each load, so a new release reaches the next visit.
 */
export const cacheControlFor = (pathname: string): string =>
  pathname.startsWith(hashedAssetPrefix) ? "public, max-age=31536000, immutable" : "no-cache"

/**
 * The web app's policy: its own scripts, styles, images and API only. It is set on every file the
 * bundle serves, a 304 included, because a 304's headers replace the cached ones and the default
 * `default-src 'none'` would then break `index.html`.
 */
export const webAppContentSecurityPolicy = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join("; ")

/** `REFOOD_WEB_DIR` is set, but the directory holds no `index.html`: the bundle was not built into it. */
export class WebBundleMissing extends Data.TaggedError("WebBundleMissing")<{ readonly directory: string }> {}

const pathnameOf = (url: string): string => {
  const end = url.search(/[?#]/u)
  return end === -1 ? url : url.slice(0, end)
}

const notFound = (request: HttpServerRequest.HttpServerRequest) =>
  HttpServerRespondable.toResponse(
    new HttpServerError.HttpServerError({ reason: new HttpServerError.RouteNotFound({ request }) })
  )

/**
 * Serves the built web app from `directory`: each file it holds, and `index.html` for any other
 * `GET` outside the server's paths and the hashed assets, so the client router can take over.
 * Routes the api registers itself are matched before this catch-all.
 */
export const webAppRoutes = (directory: string) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const fileSystem = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const root = path.resolve(directory)
      if (!(yield* fileSystem.exists(path.join(root, "index.html")))) {
        yield* new WebBundleMissing({ directory: root })
      }
      const files = yield* HttpStaticServer.make({ root, index: "index.html", spa: false })
      const serve = (request: HttpServerRequest.HttpServerRequest) =>
        files.pipe(
          Effect.provideService(HttpServerRequest.HttpServerRequest, request),
          Effect.catch(HttpServerRespondable.toResponse)
        )
      const withWebHeaders = (response: HttpServerResponse.HttpServerResponse, pathname: string) =>
        HttpServerResponse.setHeaders(response, {
          "cache-control": cacheControlFor(pathname),
          "content-security-policy": webAppContentSecurityPolicy
        })

      yield* router.add("GET", "/*", (request) =>
        Effect.gen(function* () {
          const pathname = pathnameOf(request.url)
          if (isServerPath(pathname) || !isSafePath(pathname)) {
            return yield* notFound(request)
          }
          const response = yield* serve(request)
          if (response.status !== 404) {
            return withWebHeaders(response, pathname)
          }
          if (pathname.startsWith(hashedAssetPrefix)) {
            // A chunk from an older release is gone: answer 404 rather than HTML under a script's name.
            return response
          }
          return withWebHeaders(yield* serve(request.modify({ url: "/index.html" })), "/index.html")
        })
      )
    })
  )

/** The web app's routes when `REFOOD_WEB_DIR` names its bundle, and nothing otherwise. */
export const WebAppRoutes = Layer.unwrap(
  Effect.map(Effect.service(ApiSettings), (settings) =>
    Option.match(settings.webDir, {
      onNone: () => Layer.empty,
      onSome: webAppRoutes
    })
  )
)
