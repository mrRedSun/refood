import { assert, describe, it } from "@effect/vitest"
import { DateTime, Duration, Option, Schema } from "effect"
import {
  askAgain,
  type EstimatedFood,
  type FoodFigures,
  FoodKey,
  foodGaps,
  foodKeys,
  foodQuestions,
  Ingredient,
  ingredientNutrition,
  plausible,
  referenceFoods,
  restAfter,
  withEstimates
} from "../src/index.ts"

const line = (name: string, quantity: number | null = 100, unit = "g", note?: string): Ingredient =>
  Schema.decodeUnknownSync(Ingredient)({
    name,
    amount: quantity === null ? null : { quantity, unit },
    confidence: null,
    grams: null,
    nutrition: null,
    ...(note === undefined ? {} : { note })
  })

const keyOf = (name: string, note?: string) => foodKeys({ name, note }, referenceFoods)[0]

const figures = (more: Partial<FoodFigures> = {}): FoodFigures => ({
  per100g: { kcal: 200, proteinG: 10, fatG: 8, carbsG: 22 },
  gramsPerPiece: null,
  gramsPerMl: null,
  negligible: false,
  ...more
})

const estimate = (name: string, more: Partial<FoodFigures> = {}, note?: string): EstimatedFood => ({
  key: keyOf(name, note),
  name,
  figures: figures(more)
})

const read = (ingredient: Ingredient, ...estimates: readonly EstimatedFood[]) =>
  ingredientNutrition(ingredient, withEstimates(referenceFoods, estimates))

const summary = (ingredient: Ingredient, ...estimates: readonly EstimatedFood[]) => {
  const found = read(ingredient, ...estimates)
  return found._tag === "Counted" ? [Math.round(found.totals.kcal), ...found.estimates] : found.reason
}

describe("food keys", () => {
  it("drop what changes nothing and keep what a note says of the food", () => {
    assert.strictEqual(keyOf("Натто свіжий"), keyOf("натто"))
    assert.strictEqual(keyOf("натто", "за смаком"), keyOf("натто"))
    assert.strictEqual(keyOf("паста", "дрібно нарізана"), keyOf("паста"))
    assert.notStrictEqual(keyOf("паста", "кунжутна"), keyOf("паста"))
    assert.notStrictEqual(keyOf("нут", "консервований"), keyOf("нут"))
  })

  it("go by the bare name when the note does not say which food it is", () => {
    assert.deepStrictEqual(foodKeys({ name: "цибуля", note: "для засмажки" }, referenceFoods), [keyOf("цибуля")])
    assert.deepStrictEqual(foodKeys({ name: "молоко", note: "кокосове" }, referenceFoods), [
      FoodKey.make("молоко | кокосове")
    ])
  })
})

describe("with estimates", () => {
  it("counts an unknown food with the estimate, and says so", () => {
    assert.deepStrictEqual(summary(line("натто"), estimate("натто")), [200, "modelEstimate"])
    assert.strictEqual(summary(line("натто")), "noFood")
  })

  it("keeps the list's figures for a food it knows", () => {
    assert.deepStrictEqual(summary(line("цибуля"), estimate("цибуля")), summary(line("цибуля")))
  })

  it("borrows only the weight the list lacks, and says so", () => {
    const pieces = line("гречка", 2, "piece")
    assert.strictEqual(summary(pieces), "noWeight")
    assert.deepStrictEqual(summary(pieces, estimate("гречка", { gramsPerPiece: 50 })).slice(1), [
      "variety",
      "modelEstimate",
      "pieceWeight"
    ])
  })

  it("stands where a name is not believed in that amount", () => {
    assert.strictEqual(summary(line("перець", 300)), "noFood")
    assert.deepStrictEqual(summary(line("перець", 300), estimate("перець")), [600, "modelEstimate"])
    assert.notInclude(summary(line("перець", 2), estimate("перець")), "modelEstimate")
  })

  it("counts a pinch of an unknown seasoning as nothing only when the estimate says so", () => {
    const pinch = line("чарівна приправа", null)
    assert.strictEqual(summary(pinch, estimate("чарівна приправа")), "noAmount")
    assert.deepStrictEqual(summary(pinch, estimate("чарівна приправа", { negligible: true })), [
      0,
      "modelEstimate",
      "toTaste"
    ])
  })
})

describe("what is asked", () => {
  it("is each unknown food once, with its note, amount and Recipe", () => {
    const uses = [
      { title: "Хумус", ingredient: line("тахіні особлива", 50) },
      { title: "Соус", ingredient: line("особлива тахіні", 20) },
      { title: "Соус", ingredient: line("цибуля") },
      { title: "Соус", ingredient: line("гречка", 2, "piece") }
    ]
    assert.deepStrictEqual(
      foodQuestions(uses, referenceFoods).map(({ name, title }) => [name, title]),
      [
        ["тахіні особлива", "Хумус"],
        ["гречка", "Соус"]
      ]
    )
  })
})

describe("plausible figures", () => {
  it.each([
    [{ kcal: 370, proteinG: 13, fatG: 3, carbsG: 70 }, true],
    [{ kcal: 250, proteinG: 4, fatG: 1, carbsG: 80 }, true],
    [{ kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 }, true],
    [{ kcal: 30, proteinG: 13, fatG: 3, carbsG: 70 }, false],
    [{ kcal: 800, proteinG: 1, fatG: 1, carbsG: 1 }, false],
    [{ kcal: 600, proteinG: 60, fatG: 20, carbsG: 60 }, false]
  ])("%o is %s", (per100g, expected) => {
    assert.strictEqual(plausible(per100g), expected)
  })
})

describe("asking again", () => {
  it("waits longer after each refusal, then gives the food up", () => {
    const now = DateTime.makeUnsafe("2027-01-01T00:00:00Z")
    const hours = [1, 2, 3].map((refused) =>
      Option.map(askAgain(refused, now), (due) => Duration.toHours(DateTime.distance(now, due)))
    )
    assert.deepStrictEqual(hours, [Option.some(1), Option.some(12), Option.some(72)])
    assert.deepStrictEqual(askAgain(4, now), Option.none())
  })

  it("rests longer after each unanswered call, up to six hours", () => {
    assert.strictEqual(Duration.toMinutes(restAfter(1)), 2)
    assert.strictEqual(Duration.toMinutes(restAfter(3)), 8)
    assert.strictEqual(Duration.toHours(restAfter(40)), 6)
  })
})

describe("gaps", () => {
  it("lists estimated and unknown foods by the number of Recipes that use them", () => {
    const foods = withEstimates(referenceFoods, [estimate("натто")])
    const recipes = [
      [line("натто"), line("натто"), line("цибуля")],
      [line("натто"), line("юдзу")],
      [line("мисо бленд")]
    ]
    assert.deepStrictEqual(
      foodGaps(recipes, referenceFoods, foods).map(({ name, status, recipes: count }) => [name, status, count]),
      [
        ["натто", "estimated", 2],
        ["мисо бленд", "unknown", 1],
        ["юдзу", "unknown", 1]
      ]
    )
  })
})
