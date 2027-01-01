import { HouseholdScope, makeMediaRepository } from "@refood/db"
import {
  type Dish,
  ImageTooLarge,
  ImageUnavailable,
  ImageUnsupported,
  PhotoNotFound,
  type PhotoRef,
  type PhotoSearchResult,
  PhotoSourceUnavailable,
  type RecipeImage
} from "@refood/domain"
import { type FetchError, PhotoSearch } from "@refood/importer"
import { Context, Effect, Layer, Match } from "effect"
import { SqlClient } from "effect/sql"
import { foundAttribution } from "./DishPhotos.ts"
import { attachPhoto, type Attribution } from "./media/Attach.ts"
import { trimBands } from "./media/Images.ts"
import { MediaSettings, MediaStore } from "./media/MediaStore.ts"

// Choosing a Recipe's photo among the finder's offers, for the api's endpoints and the chef's tools.

/** The statuses by which a site turns refood itself away. */
const blocking: ReadonlySet<number> = new Set([401, 403, 451])

/** Why a download failed, in the terms the api and the tools answer with. */
export const fetchFailure = (error: FetchError) =>
  Match.valueTags(error, {
    FetchRefused: (refused) =>
      refused.reason === "contentType" ? new ImageUnsupported() : new ImageUnavailable({ reason: "refused" }),
    FetchTooLarge: () => new ImageTooLarge(),
    FetchTimedOut: () => new ImageUnavailable({ reason: "timedOut" }),
    FetchFailed: ({ status }) =>
      new ImageUnavailable({ reason: status !== undefined && blocking.has(status) ? "blocked" : "unreachable" })
  })

/**
 * The bytes and credit of an offered photo. Its licence and author are read from the source again,
 * never taken from the caller, so a photo that is gone or not freely licensed is `PhotoNotFound`. Its
 * plain bands are cut away; one that is mostly border was chosen as it is, and is kept whole.
 */
export const foundPhoto = (photos: PhotoSearch["Service"], ref: PhotoRef, maxBytes: number) =>
  Effect.gen(function* () {
    const found = yield* photos.resolve(ref)
    const candidate = yield* Effect.fromOption(found, () => new PhotoNotFound())
    const downloaded = yield* photos.download(candidate, maxBytes).pipe(Effect.mapError(fetchFailure))
    const bytes = yield* trimBands(downloaded).pipe(Effect.catchTag("PhotoBordered", () => Effect.succeed(downloaded)))
    const attribution: Attribution = foundAttribution(ref, candidate.credit)
    return { bytes, attribution }
  }).pipe(Effect.catchTag("SourceUnavailable", ({ outage }) => Effect.fail(new PhotoSourceUnavailable({ outage }))))

export type PhotoRefusal = PhotoNotFound | PhotoSourceUnavailable | ImageUnavailable | ImageTooLarge | ImageUnsupported

export class RecipePhotos extends Context.Service<
  RecipePhotos,
  {
    /** Everything the sources offer for a dish, and the sources that did not answer. */
    readonly search: (
      dish: Dish,
      use: "picker" | "words"
    ) => Effect.Effect<Pick<PhotoSearchResult, "candidates" | "unavailable">>
    /**
     * Stores an offered photo for the Household and hands it to `revise`. Its files are removed
     * again when that fails.
     */
    readonly keep: <A, E, R>(
      scope: HouseholdScope["Service"],
      ref: PhotoRef,
      revise: (image: RecipeImage) => Effect.Effect<A, E, R>
    ) => Effect.Effect<A, E | PhotoRefusal, R>
  }
>()("@refood/mcp-server/RecipePhotos") {
  static readonly layer = Layer.effect(
    RecipePhotos,
    Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const store = yield* MediaStore
      const { maxImageBytes } = yield* MediaSettings
      const sql = yield* SqlClient.SqlClient

      return RecipePhotos.of({
        search: (dish, use) =>
          Effect.map(photos.find(dish, use), ({ candidates, unavailable }) => ({ candidates, unavailable })),
        keep: (scope, ref, revise) =>
          Effect.gen(function* () {
            const { attribution, bytes } = yield* foundPhoto(photos, ref, maxImageBytes)
            const records = yield* makeMediaRepository.pipe(
              Effect.provideService(SqlClient.SqlClient, sql),
              Effect.provideService(HouseholdScope, scope)
            )
            return yield* attachPhoto({
              store,
              records,
              householdId: scope.householdId,
              bytes,
              attribution,
              revise
            })
          })
      })
    })
  )
}
