import { Effect, Layer } from "effect"
import { HttpMiddleware, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http"
import { machinePaths } from "../mcp/Routes.ts"
import { ApiSettings } from "../Settings.ts"

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"])

/**
 * The CSRF rule: a request that can change something must say it comes from the app's own origin.
 * `SameSite=Lax` already keeps the session cookie off cross-site posts; this also refuses a request
 * with no `Origin` at all, which every current browser sends on a non-`GET` request.
 */
export const isAllowedOrigin = (method: string, origin: string | undefined, appOrigin: string): boolean =>
  safeMethods.has(method.toUpperCase()) || origin === appOrigin

/** Headers on every response. Pages set their own, stricter-for-them policy, which is kept. */
const defaultHeaders = {
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff"
} as const

/** An event stream is one Member's own, and reaches them as it is written: no proxy may keep or buffer it. */
const eventStreamHeaders = { "cache-control": "no-store", "x-accel-buffering": "no" } as const

const isEventStream = (response: HttpServerResponse.HttpServerResponse): boolean =>
  (response.headers["content-type"] ?? "").startsWith("text/event-stream")

const withDefaultHeaders = (response: HttpServerResponse.HttpServerResponse) =>
  Object.entries({ ...defaultHeaders, ...(isEventStream(response) ? eventStreamHeaders : {}) }).reduce(
    (current, [name, value]) =>
      current.headers[name] === undefined ? HttpServerResponse.setHeader(current, name, value) : current,
    response
  )

/** The origin check and the default security headers, for every route the app serves. */
export const SecurityMiddleware: Layer.Layer<never, never, HttpRouter.HttpRouter | ApiSettings> = HttpRouter.middleware(
  Effect.gen(function* () {
    const { origin } = yield* ApiSettings
    return (httpEffect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const path = new URL(request.url, origin).pathname
        if (!machinePaths.has(path) && !isAllowedOrigin(request.method, request.headers["origin"], origin)) {
          // No route has matched yet, so the request logger would record the raw path, invite token
          // and all. Log the refusal without it instead.
          return yield* HttpMiddleware.withLoggerDisabled(
            Effect.logWarning("Refused a request from another origin").pipe(
              Effect.annotateLogs({ method: request.method }),
              Effect.as(
                withDefaultHeaders(
                  HttpServerResponse.text("This request must come from refood itself.", { status: 403 })
                )
              )
            )
          )
        }
        return withDefaultHeaders(yield* httpEffect)
      })
  }),
  { global: true }
)
