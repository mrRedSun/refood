import {
  type CheckpointRepository,
  HouseholdRepository,
  HouseholdScope,
  type KitchenNoteRepository,
  makeCheckpointRepository,
  makeKitchenNoteRepository,
  makeMealPrepRepository,
  makePantryRepository,
  makePlanRepository,
  makeRecipeRepository,
  makeShoppingListRepository,
  type MealPrepRepository,
  type PantryRepository,
  type PlanRepository,
  type RecipeRepository,
  type ShoppingListRepository
} from "@refood/db"
import { type HouseholdTarget, type HouseholdView, KnownFoods } from "@refood/domain"
import { Context, Effect, Layer } from "effect"
import { SqlClient, SqlError } from "effect/sql"

/** The persistence one caller's planning calls work on, all of it limited to their Household. */
export class PlanningStore extends Context.Service<
  PlanningStore,
  {
    readonly actor: HouseholdScope["Service"]
    readonly plans: PlanRepository["Service"]
    readonly preps: MealPrepRepository["Service"]
    readonly lists: ShoppingListRepository["Service"]
    readonly pantry: PantryRepository["Service"]
    readonly notes: KitchenNoteRepository["Service"]
    readonly recipes: RecipeRepository["Service"]
    readonly checkpoints: CheckpointRepository["Service"]
    /** What totals are counted with. */
    readonly foods: KnownFoods["Service"]
    readonly household: Effect.Effect<HouseholdView>
    readonly targets: Effect.Effect<readonly HouseholdTarget[]>
    /** Commits every write of `effect` together, or none of them. */
    readonly atomically: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  }
>()("@refood/mcp-server/PlanningStore") {}

/** Hands out the `PlanningStore` of one caller, since its repositories capture their Household. */
export class PlanningAccess extends Context.Service<
  PlanningAccess,
  { readonly forScope: (scope: HouseholdScope["Service"]) => Effect.Effect<PlanningStore["Service"]> }
>()("@refood/mcp-server/PlanningAccess") {
  static readonly layer = Layer.effect(
    PlanningAccess,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      const households = yield* HouseholdRepository
      const foods = yield* KnownFoods
      // A failure to begin or commit is a defect; the work's own failures pass through.
      const atomically = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
        sql
          .withTransaction(Effect.result(effect).pipe(Effect.flatMap(Effect.fromResult)))
          .pipe(Effect.catchIf(SqlError.isSqlError, Effect.die))

      return PlanningAccess.of({
        forScope: (scope) =>
          Effect.gen(function* () {
            const plans = yield* makePlanRepository
            const preps = yield* makeMealPrepRepository
            const lists = yield* makeShoppingListRepository
            const pantry = yield* makePantryRepository
            const notes = yield* makeKitchenNoteRepository
            const recipes = yield* makeRecipeRepository
            const checkpoints = yield* makeCheckpointRepository
            return PlanningStore.of({
              actor: scope,
              plans,
              preps,
              lists,
              pantry,
              notes,
              recipes,
              checkpoints,
              foods,
              household: Effect.provideService(households.current, HouseholdScope, scope),
              targets: Effect.provideService(households.targets, HouseholdScope, scope),
              atomically
            })
          }).pipe(Effect.provideService(SqlClient.SqlClient, sql), Effect.provideService(HouseholdScope, scope))
      })
    })
  )
}
