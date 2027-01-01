/**
 * Reports how many common ingredient names the reference data knows:
 *
 *   pnpm foods:coverage
 */
import common from "../../packages/domain/test/fixtures/common-ingredients.json" with { type: "json" }
import { referenceFoods } from "../../packages/domain/src/index.ts"
import { Option } from "effect"

const found = common.map((name) => ({ name, match: referenceFoods({ name }) }))
for (const { name, match } of found) {
  console.log(
    `${name}: ${Option.match(match, {
      onNone: () => "-",
      onSome: ({ food, assumed }) => `${food.id}${assumed ? " (approximate)" : ""}`
    })}`
  )
}
const matched = found.filter(({ match }) => Option.isSome(match)).length
console.log(
  `\n${String(matched)} of ${String(common.length)} matched (${String(Math.round((matched / common.length) * 100))}%)`
)
