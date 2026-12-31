import type { MediaRepository } from "@refood/db"
import { type HouseholdId, MediaId, type RecipeImage } from "@refood/domain"
import { Effect } from "effect"
import { randomUUID } from "node:crypto"
import type { MediaStore } from "@refood/mcp-server"

type WithoutFile<Image> = Image extends RecipeImage ? Omit<Image, "mediaId"> : never

/** Where a photo came from and whom to credit: a `RecipeImage` before it has a stored file. */
export type Attribution = WithoutFile<RecipeImage>

/**
 * Stores an image for a Household and hands the resulting photo to `revise`. When anything after
 * the files are written fails, a revision conflict included, the files and their record are
 * removed. Only the storing can be interrupted: once the files exist, an interruption waits, so it
 * can never remove a file that a committed revision already names.
 */
export const attachPhoto = <A, E, R>(options: {
  readonly store: MediaStore["Service"]
  readonly records: MediaRepository["Service"]
  readonly householdId: HouseholdId
  readonly bytes: Uint8Array
  readonly attribution: Attribution
  readonly revise: (image: RecipeImage) => Effect.Effect<A, E, R>
}) =>
  Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const { attribution, bytes, householdId, records, revise, store } = options
      const mediaId = MediaId.make(randomUUID())
      const size = yield* restore(store.save(householdId, mediaId, bytes))
      return yield* records.add(mediaId, size).pipe(
        Effect.andThen(Effect.suspend(() => revise({ mediaId, ...attribution }))),
        Effect.onError(() => records.remove(mediaId).pipe(Effect.andThen(store.remove(householdId, mediaId))))
      )
    })
  )
