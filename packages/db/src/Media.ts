import type { MediaId } from "@refood/domain"
import { Context, Effect } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

/**
 * Which stored images belong to the Household. The files themselves are kept by the app; this is
 * the record it checks before serving one.
 */
export class MediaRepository extends Context.Service<
  MediaRepository,
  {
    /** Records a stored WebP image of `bytes` bytes as the Household's. */
    readonly add: (id: MediaId, bytes: number) => Effect.Effect<void>
    /** Whether the Household has this image. Another Household's reads as absent. */
    readonly has: (id: MediaId) => Effect.Effect<boolean>
    readonly remove: (id: MediaId) => Effect.Effect<void>
  }
>()("@refood/db/MediaRepository") {}

/** The repository for one Household, built per request from the request's `HouseholdScope`. */
export const makeMediaRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const { householdId } = yield* HouseholdScope

  return MediaRepository.of({
    add: Effect.fn("MediaRepository.add")(function* (id: MediaId, bytes: number) {
      yield* sql`
        INSERT INTO media (id, household_id, path, content_type, bytes)
        VALUES (${id}, ${householdId}, ${`${householdId}/${id}.webp`}, 'image/webp', ${bytes})
      `
    }, Effect.orDie),
    has: Effect.fn("MediaRepository.has")(function* (id: MediaId) {
      const rows = yield* sql`SELECT 1 FROM media WHERE id = ${id} AND household_id = ${householdId}`
      return rows.length > 0
    }, Effect.orDie),
    remove: Effect.fn("MediaRepository.remove")(function* (id: MediaId) {
      yield* sql`DELETE FROM media WHERE id = ${id} AND household_id = ${householdId}`
    }, Effect.orDie)
  })
})
