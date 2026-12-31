import type { SilpoAuthorizationCallback } from "@refood/silpo"
import { Effect, Layer, Option } from "effect"
import { HttpMiddleware, HttpRouter, HttpServerResponse } from "effect/http"
import { SilpoAccounts, silpoCallbackPath } from "../SilpoAccounts.ts"
import { WebSessions } from "../WebSessions.ts"
import { readCookie, sessionCookieName } from "./Cookies.ts"
import { householdScope } from "./HouseholdScope.ts"

/** The callback's parameters. One given twice is ambiguous, so it counts as absent. */
const callbackOf = (url: string): SilpoAuthorizationCallback => {
  const params = new URL(url, "http://refood.invalid").searchParams
  const single = (name: string) => {
    const [value, ...more] = params.getAll(name)
    return more.length > 0 ? undefined : value
  }
  const code = single("code")
  const state = single("state")
  const iss = single("iss")
  const error = single("error")
  return {
    ...(code === undefined ? {} : { code }),
    ...(state === undefined ? {} : { state }),
    ...(iss === undefined ? {} : { iss }),
    ...(error === undefined ? {} : { error })
  }
}

/** What a Silpo authorization server and a returning browser ask of this app. */
export const SilpoRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const accounts = yield* SilpoAccounts
    const sessions = yield* WebSessions

    /** The signed-in Member with their Household, and the session they are in. */
    const session = Effect.gen(function* () {
      const token = yield* readCookie(sessionCookieName)
      const member = yield* Effect.transposeOption(Option.map(token, sessions.current))
      const actor = yield* Effect.transposeOption(
        Option.map(Option.flatten(member), (found) => Effect.option(householdScope(found)))
      )
      return Option.all({ token, actor: Option.flatten(actor) })
    })

    const callback = HttpRouter.add("GET", silpoCallbackPath, (request) =>
      Effect.gen(function* () {
        const location = yield* accounts.finish(yield* session, callbackOf(request.url))
        return HttpServerResponse.redirect(location, { status: 303, headers: { "cache-control": "no-store" } })
      }).pipe(
        // The query holds the code and the state, so this request stays out of the request log.
        HttpMiddleware.withLoggerDisabled
      )
    )

    const document = Option.match(accounts.clientDocument, {
      onNone: () => Layer.empty,
      onSome: ({ body, path }) =>
        HttpRouter.add(
          "GET",
          path,
          HttpServerResponse.jsonUnsafe(body, { headers: { "cache-control": "public, max-age=3600" } })
        )
    })

    return Layer.merge(callback, document)
  })
)
