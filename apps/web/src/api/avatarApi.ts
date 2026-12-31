import { type AvatarsGroup, type MemberPicture, type SignInRequired } from "@refood/domain"
import { Data, Effect, Stream } from "effect"
import type { HttpApiClient } from "effect/http-api"
import { callTimeout, transportFailures, type ApiUnavailable } from "./errors.ts"

type Common = SignInRequired | ApiUnavailable

/** The api would not keep this file as a picture. */
export class PictureRefused extends Data.TaggedError("PictureRefused")<{
  readonly reason: "unsupported" | "tooLarge"
}> {}

/** A picture crosses a slow phone line, so it gets longer than other calls. */
const uploadTimeout = "60 seconds"

/** Profile pictures: whose the Member may see, and the Member's own. */
export interface AvatarApiShape {
  readonly pictures: Effect.Effect<readonly MemberPicture[], Common>
  readonly uploadPicture: (bytes: Uint8Array) => Effect.Effect<MemberPicture, Common | PictureRefused>
  readonly removePicture: Effect.Effect<void, Common>
}

/** `AvatarApiShape` over the derived `RefoodApi` client. */
export const avatarApi = (client: HttpApiClient.Client<typeof AvatarsGroup>): AvatarApiShape => ({
  pictures: client.avatars.list().pipe(Effect.timeout(callTimeout), Effect.catchTags(transportFailures)),
  uploadPicture: (bytes) =>
    client.avatars.upload({ payload: Stream.make(bytes) }).pipe(
      Effect.timeout(uploadTimeout),
      Effect.catchTags({
        ...transportFailures,
        ImageUnsupported: () => Effect.fail(new PictureRefused({ reason: "unsupported" })),
        ImageTooLarge: () => Effect.fail(new PictureRefused({ reason: "tooLarge" }))
      })
    ),
  removePicture: client.avatars
    .remove()
    .pipe(Effect.asVoid, Effect.timeout(callTimeout), Effect.catchTags(transportFailures))
})
