import { assert, describe, it } from "@effect/vitest"
import { Option, Schema, Struct } from "effect"
import { chefStandardProblems, PositiveQuantity, RecipeContent } from "../src/index.ts"

const omelette = Schema.decodeUnknownSync(RecipeContent)({
  title: "Omelette",
  locale: "en",
  servings: 1,
  description: "A soft omelette.",
  prepMinutes: 3,
  cookMinutes: 4,
  totalMinutes: 7,
  equipment: ["frying pan, 20 cm"],
  storage: "Eat at once.",
  ingredients: [
    { name: "egg", amount: { quantity: 2, unit: "piece" }, confidence: null, grams: 110, nutrition: null },
    { name: "salt", amount: { quantity: 2, unit: "g" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    {
      title: "Beat",
      text: "Beat the eggs with the salt.",
      timerSeconds: 60,
      doneWhen: "No streaks of white remain.",
      uses: [
        { ingredient: 0, amount: { quantity: 2, unit: "piece" } },
        { ingredient: 1, amount: { quantity: 2, unit: "g" } }
      ]
    },
    { title: "Fry", text: "Fry.", timerSeconds: 240, doneWhen: "The top is just set.", uses: [] }
  ]
})

const problems = (change: (content: RecipeContent) => RecipeContent) =>
  chefStandardProblems(change(omelette))
    .map((problem) => problem.message)
    .join("\n")

describe("chefStandardProblems", () => {
  it("accepts a complete Recipe", () => {
    assert.deepStrictEqual(chefStandardProblems(omelette), [])
  })

  it("names a listed ingredient that no step uses", () => {
    const unused = problems((content) => ({
      ...content,
      ingredients: [
        ...content.ingredients,
        {
          name: "dill",
          amount: Option.some({ quantity: PositiveQuantity.make(5), unit: "g" }),
          confidence: Option.none(),
          grams: Option.none(),
          nutrition: Option.none()
        }
      ]
    }))
    assert.include(unused, '"dill" is listed, but no step uses it')
  })

  it("names a missing amount, a spoon measure, and steps that do not add up", () => {
    const salt = (amount: RecipeContent["ingredients"][number]["amount"]) =>
      problems((content) => ({
        ...content,
        ingredients: content.ingredients.map((ingredient) =>
          ingredient.name === "salt" ? { ...ingredient, amount } : ingredient
        )
      }))
    assert.include(salt(Option.none()), '"salt" has no amount')
    assert.include(salt(Option.some({ quantity: PositiveQuantity.make(1), unit: "tsp" })), "is in tsp")
    assert.include(salt(Option.some({ quantity: PositiveQuantity.make(5), unit: "g" })), "The steps use 2 g")
  })

  it("names what a step and the Recipe lack", () => {
    const bare = problems((content) => {
      const rest = Struct.omit(content, ["description", "equipment"])
      return { ...rest, steps: [{ text: "Cook it.", timerSeconds: Option.none() }] }
    })
    assert.include(bare, "lacks: description, equipment")
    assert.include(bare, "Step 1 lacks a short title, what goes in")
  })
})
