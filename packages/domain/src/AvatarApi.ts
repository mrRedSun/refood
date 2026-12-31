import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ImageTooLarge, ImageUnsupported, SessionAuth } from "./Api.ts"
import { AvatarId, MemberId } from "./Ids.ts"

/** Which picture a Member has now. A Member with none is not listed. */
export const MemberPicture = Schema.Struct({ memberId: MemberId, avatarId: AvatarId })
export type MemberPicture = typeof MemberPicture.Type

/** Where the picture is served, to the Member and to their Household only. */
export const avatarPath = (id: AvatarId): string => `/media/avatars/${id}`

/**
 * Profile pictures. `list` names the caller's own and those of their Household's Members; the two
 * writes act on the signed-in Member alone, so no request can name whose picture it changes.
 */
export class AvatarsGroup extends HttpApiGroup.make("avatars")
  .add(
    HttpApiEndpoint.get("list", "/avatars", { success: Schema.Array(MemberPicture) }),
    HttpApiEndpoint.put("upload", "/avatar", {
      payload: HttpApiSchema.StreamUint8Array({ contentType: "application/octet-stream" }),
      success: MemberPicture,
      error: [ImageTooLarge, ImageUnsupported]
    }),
    HttpApiEndpoint.delete("remove", "/avatar", { success: HttpApiSchema.NoContent })
  )
  .middleware(SessionAuth)
  .prefix("/api") {}
