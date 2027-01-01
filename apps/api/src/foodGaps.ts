// For the maintainer: prints the foods whose figures are estimated or unknown, most used first,
// with the number of saved Recipes that use each. It reads `DATABASE_URL` and changes nothing.
//
//   pnpm foods:gaps
//   docker compose exec api node src/main.ts food-gaps
import { AttachedDatabaseLive, KnownFoodsLive, usedRecipes } from "@refood/db"
import { foodGaps, KnownFoods, referenceFoods } from "@refood/domain"
import { Console, Effect, Layer, Option } from "effect"

const report = Effect.gen(function* () {
  const known = yield* KnownFoods
  const recipes = (yield* usedRecipes(Option.none())).filter(({ saved }) => saved)
  const lines = recipes.map(({ ingredients }) => ingredients)
  const gaps = foodGaps(lines, referenceFoods, yield* known.forLines(lines.flat()))
  yield* Console.log("recipes\tstatus\tfood")
  yield* Effect.forEach(gaps, ({ recipes: count, status, name }) => Console.log(`${String(count)}\t${status}\t${name}`))
})

export const printFoodGaps = report.pipe(Effect.provide(KnownFoodsLive.pipe(Layer.provideMerge(AttachedDatabaseLive))))
