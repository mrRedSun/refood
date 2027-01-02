import {
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdRepository,
  HouseholdRepositoryLive,
  HouseholdScope,
  KitchenNoteRepository,
  KitchenNoteRepositoryLive,
  MealPrepRepository,
  MealPrepRepositoryLive,
  PantryRepository,
  PantryRepositoryLive,
  PlanRepository,
  PlanRepositoryLive,
  RecipeRepository,
  RecipeRepositoryLive,
  ShoppingListRepository,
  ShoppingListRepositoryLive,
  ShownProductRepository,
  ShownProductRepositoryLive
} from "@refood/db"
import type { HouseholdView } from "@refood/domain"
import { Context, Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"

/** The repositories of one Household, as one caller sees them. */
export interface Repositories {
  readonly recipes: RecipeRepository["Service"]
  readonly checkpoints: CheckpointRepository["Service"]
  readonly notes: KitchenNoteRepository["Service"]
  readonly plans: PlanRepository["Service"]
  readonly preps: MealPrepRepository["Service"]
  readonly lists: ShoppingListRepository["Service"]
  readonly pantry: PantryRepository["Service"]
  readonly products: ShownProductRepository["Service"]
  /** The caller's Household and its current Members. */
  readonly household: Effect.Effect<HouseholdView>
}

/**
 * Hands out repositories bound to the caller's Household. Every repository takes the Household from
 * this scope and never from a tool argument, which is what isolates Households.
 */
export class HouseholdData extends Context.Service<
  HouseholdData,
  { readonly forScope: (scope: HouseholdScope["Service"]) => Effect.Effect<Repositories> }
>()("@refood/mcp-server/HouseholdData") {
  static readonly layer = Layer.effect(
    HouseholdData,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const repositories = Effect.gen(function* () {
        const households = yield* HouseholdRepository
        return {
          recipes: yield* RecipeRepository,
          checkpoints: yield* CheckpointRepository,
          notes: yield* KitchenNoteRepository,
          plans: yield* PlanRepository,
          preps: yield* MealPrepRepository,
          lists: yield* ShoppingListRepository,
          pantry: yield* PantryRepository,
          products: yield* ShownProductRepository,
          household: households.current
        }
      })
      return HouseholdData.of({
        forScope: (scope) =>
          repositories.pipe(
            Effect.map((found) => ({
              ...found,
              household: Effect.provideService(found.household, HouseholdScope, scope)
            })),
            Effect.provide(
              Layer.mergeAll(
                RecipeRepositoryLive,
                CheckpointRepositoryLive,
                KitchenNoteRepositoryLive,
                PlanRepositoryLive,
                MealPrepRepositoryLive,
                ShoppingListRepositoryLive,
                PantryRepositoryLive,
                ShownProductRepositoryLive,
                HouseholdRepositoryLive
              ).pipe(Layer.provide([Layer.succeed(HouseholdScope, scope), Layer.succeed(SqlClient.SqlClient, sql)])),
              { local: true }
            )
          )
      })
    })
  )
}
