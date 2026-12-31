import { CurrentMember, type MediaId, MediaNotFound, RefoodApi } from "@refood/domain"
import { Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { MediaAccess } from "../media/MediaAccess.ts"
import { MediaStore, type MediaVariant } from "../media/MediaStore.ts"
import { householdScope } from "./HouseholdScope.ts"

export const MediaHandlers = HttpApiBuilder.group(
  RefoodApi,
  "media",
  Effect.fn(function* (handlers) {
    const access = yield* MediaAccess
    const store = yield* MediaStore

    /**
     * One of the Household's images. The ownership check comes first, so another Household gets the
     * same 404 as an unknown id, whatever it sends. A browser may keep the image but has to ask
     * again each time, so a lost session or Household ends its access.
     */
    const serve = (id: MediaId, variant: MediaVariant) =>
      Effect.gen(function* () {
        const scope = yield* householdScope(yield* CurrentMember)
        const records = yield* access.forScope(scope)
        if (!(yield* records.has(id))) {
          yield* Effect.fail(new MediaNotFound())
        }
        const etag = `"${id}-${variant}"`
        const headers = {
          etag,
          "cache-control": "private, no-cache",
          "cross-origin-resource-policy": "same-origin"
        }
        const request = yield* HttpServerRequest.HttpServerRequest
        const known = request.headers["if-none-match"]?.split(",").map((value) => value.trim()) ?? []
        if (known.includes(etag)) {
          return HttpServerResponse.empty({ status: 304, headers })
        }
        const bytes = yield* store.read(scope.householdId, id, variant)
        return yield* Option.match(bytes, {
          onNone: () => Effect.fail(new MediaNotFound()),
          onSome: (body) => Effect.succeed(HttpServerResponse.uint8Array(body, { contentType: "image/webp", headers }))
        })
      })

    return handlers
      .handle("image", ({ params }) => serve(params.id, "full"))
      .handle("thumbnail", ({ params }) => serve(params.id, "thumbnail"))
  })
)
