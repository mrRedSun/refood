import { HouseholdScope, makeMediaRepository, type MediaRepository } from "@refood/db"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

/** Hands out a `MediaRepository` for one request's Household, as `RecipeAccess` does for Recipes. */
export class MediaAccess extends Context.Service<
  MediaAccess,
  { readonly forScope: (scope: HouseholdScope["Service"]) => Effect.Effect<MediaRepository["Service"]> }
>()("@refood/api/MediaAccess") {
  static readonly layer = Layer.effect(
    MediaAccess,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      return MediaAccess.of({
        forScope: (scope) =>
          makeMediaRepository.pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
            Effect.provideService(HouseholdScope, scope)
          )
      })
    })
  )
}
