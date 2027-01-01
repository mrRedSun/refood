import { assert, describe, layer } from "@effect/vitest"
import { PhotoLookedFor, RecipeView } from "@refood/domain"
import { Effect, Option } from "effect"
import { json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { createRecipe, E2e, inHousehold, person } from "./support/World.ts"

describe.skipIf(!hasTestDatabase)("a Recipe opened without a photo", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("is looked for, answers without one when no source can be reached, and is left as it was", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* createRecipe(browser)
        const path = `/api/recipes/${recipe.id}/photo/look`

        const first = yield* json(PhotoLookedFor, yield* browser.request("POST", path))
        assert.deepStrictEqual(first.recipe, Option.none())
        // Nothing was found, so opening it again the same day asks for nothing and answers the same.
        const again = yield* json(PhotoLookedFor, yield* browser.request("POST", path))
        assert.deepStrictEqual(again.recipe, Option.none())
        const after = yield* json(RecipeView, yield* browser.request("GET", `/api/recipes/${recipe.id}`))
        assert.strictEqual(after.revisionNumber, 1)
        assert.isTrue(Option.isNone(after.image))

        // Another Household's Member does not learn that it is there.
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        assert.strictEqual((yield* stranger.request("POST", path)).status, 404)
      })
    )
  })
})
