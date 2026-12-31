import { AvatarRepository } from "@refood/db"
import { type AvatarId, CurrentMember, type MediaId, MediaNotFound, RefoodApi } from "@refood/domain"
import { Effect, Option } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { MediaAccess } from "../media/MediaAccess.ts"
import { MediaStore, type MediaVariant } from "@refood/mcp-server"
import { householdScope } from "./HouseholdScope.ts"

export const MediaHandlers = HttpApiBuilder.group(
  RefoodApi,
  "media",
  Effect.fn(function* (handlers) {
    const access = yield* MediaAccess
    const avatars = yield* AvatarRepository
    const store = yield* MediaStore

    /**
     * A profile picture, for its Member and their Household. Anyone else gets the same 404 as for an
     * unknown id. A new picture has a new id, so a browser may keep one for good; `vary` makes it
     * ask again once the session cookie changes.
     */
    const serveAvatar = (id: AvatarId) =>
      Effect.gen(function* () {
        const viewer = yield* CurrentMember
        const owner = yield* avatars.ownerFor(viewer.id, id)
        const bytes = Option.isNone(owner) ? Option.none<Uint8Array>() : yield* store.readAvatar(owner.value, id)
        return yield* Option.match(bytes, {
          onNone: () => Effect.fail(new MediaNotFound()),
          onSome: (body) =>
            Effect.succeed(
              HttpServerResponse.uint8Array(body, {
                contentType: "image/webp",
                headers: {
                  "cache-control": "private, max-age=31536000, immutable",
                  vary: "cookie",
                  "cross-origin-resource-policy": "same-origin"
                }
              })
            )
        })
      })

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
      .handle("avatar", ({ params }) => serveAvatar(params.id))
  })
)
