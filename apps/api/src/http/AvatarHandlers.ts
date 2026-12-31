import { AvatarRepository } from "@refood/db"
import { CurrentMember, RefoodApi } from "@refood/domain"
import { MediaStore, removeAvatar, replaceAvatar } from "@refood/mcp-server"
import { Effect } from "effect"
import { HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ApiSettings } from "../Settings.ts"
import { readUpload } from "./Upload.ts"

/** The signed-in Member's profile picture, and the pictures of their Household. */
export const AvatarHandlers = HttpApiBuilder.group(
  RefoodApi,
  "avatars",
  Effect.fn(function* (handlers) {
    const records = yield* AvatarRepository
    const store = yield* MediaStore
    const { maxImageBytes } = (yield* ApiSettings).media

    return handlers
      .handle("list", () => Effect.flatMap(Effect.service(CurrentMember), ({ id }) => records.visibleTo(id)))
      .handle("upload", ({ payload }) =>
        Effect.gen(function* () {
          const { id } = yield* CurrentMember
          const bytes = yield* readUpload(payload, maxImageBytes)
          return { memberId: id, avatarId: yield* replaceAvatar({ store, records }, id, bytes) }
        })
      )
      .handle("remove", () =>
        Effect.gen(function* () {
          const { id } = yield* CurrentMember
          yield* removeAvatar({ store, records }, id)
          return HttpServerResponse.empty({ status: 204 })
        })
      )
  })
)
