import { HouseholdScope, makeMediaRepository } from "@refood/db"
import {
  type ChatViewer,
  DishPhotos,
  fittingPhotos,
  MediaId,
  type PhotoCandidate,
  type PhotoRef,
  type RecipeImage
} from "@refood/domain"
import { PhotoSearch } from "@refood/importer"
import { Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { randomUUID } from "node:crypto"
import { MediaSettings, MediaStore } from "./media/MediaStore.ts"

type Stored<Image> = Image extends RecipeImage ? Omit<Image, "mediaId"> : never

/** The credit of a photo a source vouches for, before it has a stored file. */
export const foundAttribution = (ref: PhotoRef, credit: PhotoCandidate["credit"]): Stored<RecipeImage> => {
  const source = ref._tag === "Commons" ? "wikimediaCommons" : "openverse"
  switch (credit.license) {
    case "CC0":
    case "PD":
      return { source, license: credit.license, sourceUrl: Option.some(credit.sourceUrl), author: credit.author }
    case "CC-BY":
    case "CC-BY-SA":
      return { source, license: credit.license, sourceUrl: credit.sourceUrl, author: credit.author }
  }
}

/** How long a card waits for its photo at most. */
const lookupTimeout = "20 seconds"

/** `DishPhotos` over the openly licensed photo sources, keeping the file for the Household. */
export const DishPhotosLive = Layer.effect(
  DishPhotos,
  Effect.gen(function* () {
    const photos = yield* PhotoSearch
    const store = yield* MediaStore
    const { maxImageBytes } = yield* MediaSettings
    const sql = yield* SqlClient.SqlClient

    const keep = (viewer: ChatViewer, candidate: PhotoCandidate) =>
      Effect.gen(function* () {
        const bytes = yield* photos.download(candidate, maxImageBytes)
        const mediaId = MediaId.make(randomUUID())
        const records = yield* makeMediaRepository.pipe(
          Effect.provideService(SqlClient.SqlClient, sql),
          Effect.provideService(HouseholdScope, viewer)
        )
        const size = yield* store.save(viewer.householdId, mediaId, bytes)
        yield* records.add(mediaId, size)
        const image: RecipeImage = { mediaId, ...foundAttribution(candidate.ref, candidate.credit) }
        return image
      })

    return DishPhotos.of({
      find: (viewer, dish) =>
        photos.find(dish).pipe(
          Effect.flatMap(({ candidates }) =>
            Effect.firstSuccessOf(
              // A file that cannot be fetched or decoded gives way to the next fitting one.
              [
                Effect.fail("none" as const),
                ...fittingPhotos(dish, candidates)
                  .slice(0, 2)
                  .map((c) => keep(viewer, c))
              ]
            )
          ),
          Effect.timeout(lookupTimeout),
          Effect.option,
          // A card without a photo is fine, whatever went wrong. Search terms stay out of the log.
          Effect.catchDefect(() => Effect.as(Effect.logWarning("A dish photo lookup crashed"), Option.none()))
        )
    })
  })
)
