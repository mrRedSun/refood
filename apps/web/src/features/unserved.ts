import { Effect, Layer } from "effect"
import { ChefApi, ChefUnavailable } from "./cooking/api/ChefApi.ts"
import { NotServedYet, RecipeApi } from "./recipes/api/RecipeApi.ts"

const notServed = Effect.suspend(() => Effect.fail(new NotServedYet()))

/**
 * What the app runs on until the `HttpApi` contract has the Recipe, import and chat endpoints: every
 * call says so, and the views show it. Replace these layers with adapters over the contract.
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
  Layer.succeed(ChefApi, ChefApi.of({ ask: () => Effect.fail(new ChefUnavailable({ reason: "notServed" })) }))
)
