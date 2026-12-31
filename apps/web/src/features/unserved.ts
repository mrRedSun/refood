import { Effect, Layer } from "effect"
import { ChefApi, ChefUnavailable } from "./cooking/api/ChefApi.ts"
import { NotServedYet, RecipeApi } from "./recipes/api/RecipeApi.ts"

const notServed = Effect.suspend(() => Effect.fail(new NotServedYet()))

/** Ask Chef is not yet in the `RefoodApi` contract; the drawer says so until it is connected. */
export const unservedChef = Layer.succeed(
  ChefApi,
  ChefApi.of({ ask: () => Effect.fail(new ChefUnavailable({ reason: "notServed" })) })
)

/**
 * A wholly disconnected kitchen layer for testing the "not served yet" path across all Recipe and
 * Chef operations.
 */
export const unservedKitchen = Layer.merge(
  Layer.succeed(
    RecipeApi,
    RecipeApi.of({
      list: () => notServed,
      listDeleted: notServed,
      get: () => notServed,
      create: () => notServed,
      revise: () => notServed,
      remove: () => notServed,
      undelete: () => notServed,
      history: () => notServed,
      restore: () => notServed,
      translate: () => notServed,
      findPhotos: () => notServed,
      choosePhoto: () => notServed,
      startImport: () => notServed,
      followImport: () => notServed,
      cancelImport: () => notServed
    })
  ),
  unservedChef
)
