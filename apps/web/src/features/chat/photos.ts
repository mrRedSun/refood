// The photos of a message being written and of messages in the thread.
import { type ChatPhotoId, maxPhotosPerMessage } from "@refood/domain"
import { Effect } from "effect"
import { Base64 } from "effect/encoding"
import { openPhoto, shrinkPhoto, type PhotoUnopened } from "../../profile/picture/photo.ts"

/** The longer side of what is uploaded: enough to read a receipt, a fraction of a phone's photo. */
const uploadEdge = 1600

const jpeg = "data:image/jpeg;base64,"

/** A photo in a draft, by a key of this page's own: still being made smaller, or ready to send. */
export type DraftPhoto =
  | { readonly _tag: "Preparing"; readonly key: number }
  /** A data URL, which shows it and holds what is uploaded, and needs no releasing. */
  | { readonly _tag: "Ready"; readonly key: number; readonly url: string }

export type ReadyPhoto = Extract<DraftPhoto, { readonly _tag: "Ready" }>

/** A photo of a message in the thread: just sent from here, or as the server keeps it. */
export type ShownPhoto =
  | { readonly _tag: "Local"; readonly key: number; readonly url: string }
  | { readonly _tag: "Stored"; readonly id: ChatPhotoId }

export const shownSources = (photo: ShownPhoto): { readonly small: string; readonly large: string } =>
  photo._tag === "Local"
    ? { small: photo.url, large: photo.url }
    : { small: `/media/chat/${photo.id}/thumbnail`, large: `/media/chat/${photo.id}` }

export const readyPhotos = (photos: readonly DraftPhoto[]): readonly ReadyPhoto[] =>
  photos.filter((photo) => photo._tag === "Ready")

/** The draft once these are on their way. */
export const takenPhotos = (draft: readonly DraftPhoto[], sent: readonly ReadyPhoto[]): readonly DraftPhoto[] => {
  const keys = new Set(sent.map((photo) => photo.key))
  return draft.filter((photo) => !keys.has(photo.key))
}

/** Photos back in the draft, before any added since, as many as one message takes. */
export const returnedPhotos = (draft: readonly DraftPhoto[], back: readonly ReadyPhoto[]): readonly DraftPhoto[] =>
  [...back, ...takenPhotos(draft, back)].slice(0, maxPhotosPerMessage)

/** The chosen file made ready to send: smaller, upright, and without its metadata. */
export const preparePhoto = (file: File, key: number): Effect.Effect<ReadyPhoto, PhotoUnopened> =>
  openPhoto(file).pipe(
    Effect.flatMap((photo) => shrinkPhoto(photo, uploadEdge)),
    Effect.map((bytes): ReadyPhoto => ({ _tag: "Ready", key, url: `${jpeg}${Base64.encode(bytes)}` }))
  )

/** What a ready photo uploads. Its URL was made here, so it always decodes. */
export const photoBytes = (photo: ReadyPhoto): Effect.Effect<Uint8Array> =>
  Effect.orDie(Effect.fromResult(Base64.decode(photo.url.slice(jpeg.length))))
