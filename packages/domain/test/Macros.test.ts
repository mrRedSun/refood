import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  combine,
  type Food,
  foodLookup,
  ingredientGrams,
  Ingredient,
  ingredientNutrition,
  lineNutrition,
  fryingOilTakenUpG,
  MacroTotal,
  type NutritionTotals,
  PositiveQuantity,
  recipeMacros,
  recipeTotal,
  referenceFoods,
  RecipeContent,
  servingTotal
} from "../src/index.ts"

const ingredient = (
  name: string,
  amount: { quantity: number; unit: string } | null,
  grams: number | null,
  nutrition: { kcal: number; proteinG: number; fatG: number; carbsG: number } | null
) => ({ name, amount, confidence: null, grams, nutrition })

const oats = Schema.decodeUnknownSync(RecipeContent)({
  title: "Overnight oats",
  locale: "en",
  servings: 2,
  ingredients: [
    ingredient("Oats", { quantity: 0.1, unit: "kg" }, null, { kcal: 380, proteinG: 13, fatG: 7, carbsG: 60 }),
    ingredient("Egg", { quantity: 2, unit: "piece" }, 110, { kcal: 140, proteinG: 12, fatG: 10, carbsG: 1 }),
    ingredient("Milk", { quantity: 200, unit: "ml" }, null, { kcal: 60, proteinG: 3, fatG: 3, carbsG: 5 }),
    ingredient("Cinnamon", null, null, null)
  ],
  steps: []
})

// No food goes by these names, so each line counts with the figures written on it.
const none = foodLookup([])

const close = (actual: number, expected: number): void => {
  assert.approximately(actual, expected, 1e-9)
}

describe("ingredientGrams", () => {
  it("uses a mass amount, then the stored weight, and never guesses a density by itself", () => {
    const [oatsLine, egg, milk] = oats.ingredients
    assert.deepStrictEqual(oatsLine && ingredientGrams(oatsLine), Option.some(100))
    assert.deepStrictEqual(egg && ingredientGrams(egg), Option.some(110))
    assert.isTrue(milk !== undefined && Option.isNone(ingredientGrams(milk)))
  })
})

describe("recipeTotal", () => {
  it("adds the ingredients it can count and names the ones it cannot", () => {
    const total = recipeTotal(oats, none)
    close(total.totals.kcal, 380 + 154)
    close(total.totals.proteinG, 13 + 13.2)
    close(total.totals.fatG, 7 + 11)
    close(total.totals.carbsG, 60 + 1.1)
    assert.strictEqual(total._tag, "Partial")
    assert.deepStrictEqual(total._tag === "Partial" ? total.missing : [], ["Milk", "Cinnamon"])
  })

  it("divides by the Recipe's servings for one serving", () => {
    const serving = servingTotal(oats, none)
    close(serving.totals.kcal, (380 + 154) / 2)
    close(servingTotal(oats, none, PositiveQuantity.make(2)).totals.kcal, 380 + 154)
  })
})

describe("combine", () => {
  it("rolls servings up into a day and keeps every missing ingredient", () => {
    const day = combine([servingTotal(oats, none), servingTotal(oats, none, PositiveQuantity.make(1.5))])
    close(day.totals.kcal, ((380 + 154) / 2) * 2.5)
    assert.deepStrictEqual(day._tag === "Partial" ? day.missing : [], ["Milk", "Cinnamon", "Milk", "Cinnamon"])
  })

  it("is complete when nothing is missing", () => {
    assert.strictEqual(combine([])._tag, "Complete")
  })
})

const near = (left: number, right: number): boolean =>
  Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right))
const sameTotals = (left: NutritionTotals, right: NutritionTotals): boolean =>
  near(left.kcal, right.kcal) &&
  near(left.proteinG, right.proteinG) &&
  near(left.fatG, right.fatG) &&
  near(left.carbsG, right.carbsG)
const missing = (total: MacroTotal): readonly string[] => (total._tag === "Partial" ? total.missing : [])

// Totals as large as a week of meals can reach, so that sums stay finite.
const Bounded = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1e7 }))
const SomeTotal = Schema.Struct({
  approximate: Schema.Boolean,
  kcal: Bounded,
  proteinG: Bounded,
  fatG: Bounded,
  carbsG: Bounded,
  missing: Schema.Array(Schema.String)
})
const toTotal = ({ missing: names, approximate, ...totals }: typeof SomeTotal.Type): MacroTotal => {
  const [first, ...rest] = names
  return first === undefined
    ? MacroTotal.cases.Complete.make({ totals, approximate })
    : MacroTotal.cases.Partial.make({ totals, approximate, missing: [first, ...rest] })
}

describe("rollup properties", () => {
  it.prop("combine is commutative and associative on the totals", [SomeTotal, SomeTotal, SomeTotal], (parts) => {
    const [a, b, c] = parts.map(toTotal)
    if (a === undefined || b === undefined || c === undefined) {
      return false
    }
    const ab = combine([a, b])
    return (
      sameTotals(ab.totals, combine([b, a]).totals) &&
      sameTotals(combine([ab, c]).totals, combine([a, combine([b, c])]).totals) &&
      missing(combine([ab, c])).length === missing(a).length + missing(b).length + missing(c).length
    )
  })

  it.prop("all of a Recipe's servings add up to the Recipe's total", [RecipeContent], ([content]) => {
    const whole = recipeTotal(content, none)
    const servings = servingTotal(content, none, PositiveQuantity.make(content.servings))
    return whole._tag === servings._tag && sameTotals(whole.totals, servings.totals)
  })

  it.prop(
    "an ingredient without nutrition makes the total partial and leaves the sums alone",
    [RecipeContent],
    ([content]) => {
      const before = recipeTotal(content, none)
      const after = recipeTotal(
        {
          ...content,
          ingredients: [
            ...content.ingredients,
            {
              name: "Сіль",
              amount: Option.none(),
              confidence: Option.none(),
              grams: Option.none(),
              nutrition: Option.none()
            }
          ]
        },
        none
      )
      return after._tag === "Partial" && sameTotals(before.totals, after.totals) && missing(after).at(-1) === "Сіль"
    }
  )
})

const egg: Food = {
  id: "egg",
  source: { _tag: "Usda", fdcId: 1, description: "A test food" },
  per100g: { kcal: 140, proteinG: 12, fatG: 10, carbsG: 1 },
  en: ["egg"],
  uk: ["яйце"],
  gramsPerPiece: 50,
  gramsPerMl: 1
}
const salt: Food = {
  id: "salt",
  source: { _tag: "Usda", fdcId: 1, description: "A test food" },
  per100g: { kcal: 0, proteinG: 0, fatG: 0, carbsG: 0 },
  en: ["salt"],
  uk: ["сіль"]
}
const pepper: Food = {
  id: "pepper",
  source: { _tag: "Usda", fdcId: 1, description: "A test food" },
  per100g: { kcal: 250, proteinG: 10, fatG: 3, carbsG: 64 },
  en: ["pepper"],
  uk: ["перець"],
  atMostG: 10,
  negligible: true
}
const few = foodLookup([egg, salt, pepper])

const line = (name: string, quantity: number | null, unit = "g", confidence: "Estimated" | null = null) =>
  Schema.decodeUnknownSync(Ingredient)({
    name,
    amount: quantity === null ? null : { quantity, unit },
    confidence: confidence === null ? null : { _tag: "Estimated", basis: "a guess" },
    grams: null,
    nutrition: null
  })

const counted = (ingredient: Ingredient) => {
  const found = ingredientNutrition(ingredient, few)
  return found._tag === "Counted" ? { kcal: found.totals.kcal, estimates: found.estimates } : { reason: found.reason }
}

describe("ingredientNutrition", () => {
  it("counts a weight as it is stated", () => {
    assert.deepStrictEqual(counted(line("egg", 100)), { kcal: 140, estimates: [] })
  })

  it("weighs pieces by a typical piece, and says so", () => {
    assert.deepStrictEqual(counted(line("яйця", 2, "piece")), { kcal: 140, estimates: ["pieceWeight"] })
  })

  it("weighs millilitres by the density, and marks only a spoon or a cup", () => {
    assert.deepStrictEqual(counted(line("egg", 100, "ml")), { kcal: 140, estimates: [] })
    assert.deepStrictEqual(counted(line("egg", 2, "tbsp")), { kcal: 42, estimates: ["spoonMeasure"] })
  })

  it("marks an amount that was guessed", () => {
    assert.deepStrictEqual(counted(line("egg", 100, "g", "Estimated")), { kcal: 140, estimates: ["amount"] })
  })

  it("counts salt as nothing with any amount or none", () => {
    assert.deepStrictEqual(counted(line("salt", null)), { kcal: 0, estimates: [] })
    assert.deepStrictEqual(counted(line("salt", 2, "piece")), { kcal: 0, estimates: [] })
  })

  it("counts a spice without an amount as next to nothing, but not a count or a heap of it", () => {
    assert.deepStrictEqual(counted(line("перець", null)), { kcal: 0, estimates: ["toTaste"] })
    assert.deepStrictEqual(counted(line("перець", 2, "piece")), { reason: "noWeight" })
    assert.deepStrictEqual(counted(line("перець", 200)), { reason: "noFood" })
  })

  it("says why a line is not counted", () => {
    assert.deepStrictEqual(counted(line("egg", null)), { reason: "noAmount" })
    assert.deepStrictEqual(counted(line("unicorn", 100)), { reason: "noFood" })
  })

  it("makes a total approximate by one estimate in it, and a lower bound by one missing line", () => {
    const content = Schema.decodeUnknownSync(RecipeContent)({
      title: "Eggs",
      locale: "en",
      servings: 1,
      ingredients: [
        ingredient("egg", { quantity: 2, unit: "piece" }, null, null),
        ingredient("unicorn", { quantity: 1, unit: "g" }, null, null)
      ],
      steps: []
    })
    const total = recipeTotal(content, few)
    assert.strictEqual(total._tag, "Partial")
    assert.isTrue(total.approximate)
    close(total.totals.kcal, 140)
    assert.isFalse(recipeMacros(content, Option.some(total.totals), few).approximate)
  })
})

describe("what a stated weight and a hand-written figure are worth", () => {
  const read = (name: string, note?: string, quantity = 1000, unit = "g", confidence: "Estimated" | null = null) =>
    ingredientNutrition(
      Schema.decodeUnknownSync(Ingredient)({
        name,
        amount: { quantity, unit },
        confidence: confidence === null ? null : { _tag: confidence, basis: "guessed" },
        grams: null,
        nutrition: null,
        ...(note === undefined ? {} : { note })
      }),
      referenceFoods
    )
  const kcal = (line: ReturnType<typeof read>): number => (line._tag === "Counted" ? line.totals.kcal : Number.NaN)
  const estimates = (line: ReturnType<typeof read>) => (line._tag === "Counted" ? line.estimates : [])

  it.each(["whole chicken", "курка", "качка", "гуска", "кролик", "куряче стегно", "свинячі ребра", "яловича гомілка"])(
    "counts only what is eaten of %s",
    (name) => {
      assert.include(estimates(read(name)), "edibleShare")
    }
  )

  it("takes the bones off a weight and not off a piece", () => {
    close(kcal(read("курка")), kcal(read("курка", "без кісток")) * 0.61)
    assert.notInclude(estimates(read("drumstick", undefined, 2, "piece")), "edibleShare")
    assert.notInclude(estimates(read("rabbit", "boneless")), "edibleShare")
  })

  it("marks figures written by hand, unless they are zero", () => {
    assert.include(estimates(read("ряжанка")), "typicalFigures")
    assert.deepStrictEqual(estimates(read("лід")), [])
  })

  it("keeps a guessed amount when the figures are written on the line", () => {
    const line = ingredientNutrition(
      Schema.decodeUnknownSync(Ingredient)({
        name: "Something",
        amount: { quantity: 100, unit: "g" },
        confidence: { _tag: "Estimated", basis: "guessed" },
        grams: null,
        nutrition: { kcal: 100, proteinG: 1, fatG: 1, carbsG: 20 }
      }),
      referenceFoods
    )
    assert.deepStrictEqual(estimates(line), ["amount"])
  })
})

describe("oil for frying", () => {
  const reference = referenceFoods
  const dish = (
    oil: { quantity: number; unit: string },
    steps: readonly { text: string; uses?: readonly { ingredient: number }[] }[],
    servings = 4
  ) =>
    Schema.decodeUnknownSync(RecipeContent)({
      title: "Fried potatoes",
      locale: "en",
      servings,
      ingredients: [
        { name: "potatoes", amount: { quantity: 800, unit: "g" }, confidence: null, grams: null, nutrition: null },
        { name: "sunflower oil", amount: oil, confidence: null, grams: null, nutrition: null }
      ],
      steps: steps.map((step) => ({ timerSeconds: null, ...step }))
    })
  const oilOf = (content: RecipeContent) => lineNutrition(content, 1, reference)
  const eaten = (content: RecipeContent) => {
    const found = oilOf(content)
    return found._tag === "Counted" ? { fatG: found.totals.fatG, estimates: found.estimates } : undefined
  }

  it("counts only what the food takes up of a deep-frying medium, and marks it", () => {
    const fried = dish({ quantity: 500, unit: "ml" }, [
      { text: "Deep-fry the potatoes in hot oil.", uses: [{ ingredient: 1 }] }
    ])
    const found = eaten(fried)
    close(found?.fatG ?? 0, fryingOilTakenUpG * 4)
    assert.include(found?.estimates ?? [], "fryingOil")
    const whole = recipeTotal(fried, reference)
    assert.isTrue(whole.approximate)
    // A serving holds the potatoes and about a tablespoon of oil, not a quarter of half a litre.
    assert.isBelow(servingTotal(fried, reference).totals.kcal, 400)
  })

  it("reads a Ukrainian step, and steps with no uses recorded", () => {
    const fried = dish({ quantity: 300, unit: "ml" }, [{ text: "Обсмажте картоплю в олії до золотистого кольору." }])
    close(eaten(fried)?.fatG ?? 0, fryingOilTakenUpG * 4)
  })

  it("counts oil that stays in the dish in full: a little for sautéing, a dressing, or no frying at all", () => {
    const sauteed = dish({ quantity: 2, unit: "tbsp" }, [
      { text: "Fry the potatoes in the oil.", uses: [{ ingredient: 1 }] }
    ])
    assert.notInclude(eaten(sauteed)?.estimates ?? [], "fryingOil")
    const dressing = dish({ quantity: 200, unit: "ml" }, [
      { text: "Whisk the oil into a dressing.", uses: [{ ingredient: 1 }] }
    ])
    assert.notInclude(eaten(dressing)?.estimates ?? [], "fryingOil")
    const full = ingredientNutrition(dressing.ingredients[1] ?? line("x", null), reference)
    assert.deepStrictEqual(oilOf(dressing), full)
    // Only the steps that use the oil say what it is for.
    const elsewhere = dish({ quantity: 200, unit: "ml" }, [
      { text: "Fry the onion.", uses: [{ ingredient: 0 }] },
      { text: "Pour the oil over the salad.", uses: [{ ingredient: 1 }] }
    ])
    assert.notInclude(eaten(elsewhere)?.estimates ?? [], "fryingOil")
  })

  it("leaves a fatty food that is not nearly all fat alone", () => {
    const content = Schema.decodeUnknownSync(RecipeContent)({
      title: "Fried eggs",
      locale: "en",
      servings: 1,
      ingredients: [
        { name: "egg", amount: { quantity: 500, unit: "g" }, confidence: null, grams: null, nutrition: null }
      ],
      steps: [{ text: "Fry the eggs.", timerSeconds: null, uses: [{ ingredient: 0 }] }]
    })
    const found = lineNutrition(content, 0, reference)
    assert.isTrue(found._tag === "Counted" && !found.estimates.includes("fryingOil"))
  })
})
