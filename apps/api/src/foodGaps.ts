// For the maintainer: prints the foods whose figures are estimated or unknown, most used first,
// with the number of saved Recipes that use each, and then the foods Households corrected, with how
// many did. It reads `DATABASE_URL` and changes nothing.
//
//   pnpm foods:gaps
//   docker compose exec api node src/main.ts food-gaps
import { AttachedDatabaseLive, FoodCorrectionStore, KnownFoodsLive, usedRecipes } from "@refood/db"
import { foodGaps, KnownFoods, referenceFoods } from "@refood/domain"
import { Console, Effect, Layer, Option } from "effect"

const report = Effect.gen(function* () {
  const known = yield* KnownFoods
  const recipes = (yield* usedRecipes(Option.none())).filter(({ saved }) => saved)
  const lines = recipes.map(({ ingredients }) => ingredients)
  const gaps = foodGaps(lines, referenceFoods, yield* known.forLines(lines.flat(), Option.none()))
  yield* Console.log("recipes\tstatus\tfood")
  yield* Effect.forEach(gaps, ({ recipes: count, status, name }) => Console.log(`${String(count)}\t${status}\t${name}`))
  const corrected = yield* Effect.flatMap(FoodCorrectionStore, (store) => store.everywhere)
  yield* Console.log("\nhouseholds\tcorrected food")
  yield* Effect.forEach(corrected, ({ households, name }) => Console.log(`${String(households)}\t${name}`))
})

export const printFoodGaps = report.pipe(Effect.provide(KnownFoodsLive.pipe(Layer.provideMerge(AttachedDatabaseLive))))
