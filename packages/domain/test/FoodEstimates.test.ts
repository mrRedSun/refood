import { assert, describe, it } from "@effect/vitest"
import { DateTime, Duration, Option, Schema } from "effect"
import {
  askAgain,
  type EstimatedFood,
  type FoodFigures,
  FoodKey,
  foodGaps,
  foodSubject,
  foodQuestions,
  Ingredient,
  ingredientNutrition,
  judgeCorrection,
  judgeEstimate,
  referenceFoods,
  restAfter,
  withCorrections,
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

const keyOf = (name: string, note?: string) => foodSubject({ name, note }, referenceFoods).key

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
    // The list reads the two as one food, which the note names.
    assert.notStrictEqual(keyOf("паста", "кунжутна"), keyOf("паста"))
    assert.notStrictEqual(keyOf("нут", "консервований"), keyOf("нут"))
  })

  it("send only the name, and a note's state or percentage", () => {
    assert.deepStrictEqual(foodSubject({ name: "паста", note: "від Олі, консервована" }, referenceFoods), {
      key: FoodKey.make("паста | консервована"),
      name: "паста (консервована)"
    })
  })

  it("ask about a food the list knows by the list's own names", () => {
    assert.deepStrictEqual(
      foodSubject({ name: "цибуля", note: "для засмажки" }, referenceFoods),
      foodSubject({ name: "Цибуля" }, referenceFoods)
    )
    assert.match(keyOf("цибуля"), /^#/u)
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
    const heavy = { ...estimate("перець"), key: foodSubject(line("перець", 300), referenceFoods).key }
    assert.deepStrictEqual(summary(line("перець", 300), heavy), [600, "modelEstimate"])
    const pinch = read(line("перець", 2), estimate("перець"))
    assert.strictEqual(pinch._tag, "Counted")
    assert.notInclude(pinch._tag === "Counted" ? pinch.estimates : [], "modelEstimate")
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

describe("a Household's corrections", () => {
  const corrected = (
    ingredient: Ingredient,
    estimates: readonly EstimatedFood[],
    ...corrections: readonly EstimatedFood[]
  ) => {
    const found = ingredientNutrition(
      ingredient,
      withCorrections(referenceFoods, withEstimates(referenceFoods, estimates), corrections)
    )
    return found._tag === "Counted"
      ? [
          Math.round(found.totals.kcal),
          found.source._tag === "Food" ? found.source.food.source._tag : "",
          ...found.estimates
        ]
      : found.reason
  }
  const own = (name: string, more: Partial<FoodFigures> = {}) => ({
    ...estimate(name, more),
    figures: figures({ per100g: { kcal: 100, proteinG: 5, fatG: 2, carbsG: 14 }, ...more })
  })

  it("come before the reference list, for the food the list knows", () => {
    assert.deepStrictEqual(corrected(line("цибуля"), [], own("цибуля")), [100, "Household"])
    assert.deepStrictEqual(corrected(line("Цибуля", 100, "g", "для засмажки"), [], own("цибуля")), [100, "Household"])
  })

  it("come before the chef's estimate, and are no estimate", () => {
    assert.deepStrictEqual(corrected(line("натто"), [estimate("натто")], own("натто")), [100, "Household"])
  })

  it("give a piece its weight, which stays approximate", () => {
    // A typical piece stays approximate, whoever gave its weight.
    assert.deepStrictEqual(corrected(line("натто", 2, "piece"), [], own("натто", { gramsPerPiece: 50 })), [
      100,
      "Household",
      "pieceWeight"
    ])
    assert.strictEqual(corrected(line("натто", 2, "piece"), [], own("натто")), "noWeight")
  })

  it("leave every other food as it was", () => {
    assert.deepStrictEqual(corrected(line("цибуля"), [], own("натто")), corrected(line("цибуля"), []))
  })

  it("are kept only when 100 g can hold them and the energy adds up", () => {
    assert.strictEqual(judgeCorrection(figures())._tag, "Accepted")
    assert.deepStrictEqual(judgeCorrection(figures({ per100g: { kcal: 950, proteinG: 0, fatG: 100, carbsG: 0 } })), {
      _tag: "Refused",
      reason: "impossible"
    })
    assert.deepStrictEqual(judgeCorrection(figures({ per100g: { kcal: 40, proteinG: 30, fatG: 20, carbsG: 30 } })), {
      _tag: "Refused",
      reason: "energyMismatch"
    })
    const weighed = judgeCorrection(figures({ gramsPerPiece: 60, gramsPerMl: 1.03 }))
    assert.deepStrictEqual(
      weighed._tag === "Accepted" ? [weighed.figures.gramsPerPiece, weighed.figures.gramsPerMl] : [],
      [60, 1.03]
    )
  })
})

describe("what is asked", () => {
  it("is each unknown food once", () => {
    const lines = [line("тахіні особлива", 50), line("особлива тахіні", 20), line("цибуля"), line("гречка", 2, "piece")]
    assert.deepStrictEqual(
      foodQuestions(lines, referenceFoods).map(({ name }) => name),
      ["тахіні особлива", "dry buckwheat / гречка суха"]
    )
  })
})

describe("judging an answer", () => {
  const answer = (kcal: number | null, proteinG: number, fatG: number, carbsG: number) =>
    judgeEstimate(Option.some({ kcal, proteinG, fatG, carbsG, gramsPerPiece: 9000, gramsPerMl: 1, negligible: false }))
  const outcome = (verdict: ReturnType<typeof judgeEstimate>) =>
    verdict._tag === "Accepted" ? "accepted" : verdict.reason

  it.each([
    [answer(370, 13, 3, 70), "accepted"],
    [answer(250, 4, 1, 80), "accepted"],
    [answer(0, 0, 0, 0), "accepted"],
    [answer(30, 13, 3, 70), "energyMismatch"],
    [answer(800, 1, 1, 1), "energyMismatch"],
    [answer(600, 60, 20, 60), "energyMismatch"],
    [answer(950, 0, 100, 0), "impossible"],
    [answer(-1, 0, 0, 0), "impossible"],
    [answer(null, 1, 1, 1), "noFigures"],
    [judgeEstimate(Option.none()), "noFigures"]
  ])("%o is %s", (verdict, expected) => {
    assert.strictEqual(outcome(verdict), expected)
  })

  it("leaves out a weight that cannot be one", () => {
    const verdict = answer(370, 13, 3, 70)
    assert.deepStrictEqual(
      verdict._tag === "Accepted" ? [verdict.figures.gramsPerPiece, verdict.figures.gramsPerMl] : [],
      [null, 1]
    )
  })
})

describe("asking again", () => {
  it("waits longer after each refusal, and never gives a food up", () => {
    const now = DateTime.makeUnsafe("2027-01-01T00:00:00Z")
    const hours = [1, 2, 3, 4, 9].map((refused) => Duration.toHours(DateTime.distance(now, askAgain(refused, now))))
    assert.deepStrictEqual(hours, [1, 12, 72, 720, 720])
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
