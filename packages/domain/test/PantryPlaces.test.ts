import { assert, describe, it } from "@effect/vitest"
import { Schema } from "effect"
import { PantryItem, type PantryPlace, proposedPlace, usualPlace } from "../src/index.ts"

const usual: Readonly<Record<PantryPlace, readonly string[]>> = {
  fridge: [
    "молоко",
    "Яйця",
    "яєць",
    "куряче філе",
    "курячого філе",
    "Куряче філе",
    "курячі стегна",
    "свинина",
    "фарш яловичий",
    "ковбаса",
    "сосиски",
    "риба",
    "лосось",
    "креветки",
    "вершкове масло",
    "масло без солі",
    "сметана",
    "кефір",
    "йогурт з ваніллю",
    "твердий сир",
    "вершки",
    "помідори",
    "огірки",
    "морква",
    "перець",
    "болгарський перець",
    "зелена цибуля",
    "кріп",
    "петрушка",
    "печериці",
    "майонез",
    "milk",
    "chocolate milk",
    "eggs",
    "chicken",
    "ground beef",
    "bacon",
    "unsalted butter",
    "cream cheese",
    "vanilla yogurt",
    "bell pepper",
    "cherry tomatoes",
    "lettuce",
    "spring onions",
    "green beans",
    "fresh basil"
  ],
  freezer: [
    "заморожений горошок",
    "заморожена риба",
    "заморожені овочі",
    "морозиво",
    "frozen peas",
    "frozen chicken",
    "ice cream",
    "vanilla ice cream"
  ],
  spices: [
    "сіль",
    "морська сіль",
    "паприка",
    "копчена паприка",
    "мелений перець",
    "чорний перець",
    "перець горошком",
    "духм’яний перець",
    "сушений кріп",
    "куркума",
    "кориця",
    "лавровий лист",
    "приправа для курки",
    "орегано",
    "salt",
    "paprika",
    "pepper",
    "black pepper",
    "ground coriander",
    "garlic powder",
    "dried basil",
    "cinnamon",
    "chicken seasoning"
  ],
  pantry: [
    "борошно",
    "цукор",
    "рис",
    "гречка",
    "макарони",
    "олія",
    "кокосове молоко",
    "сухе молоко",
    "згущене молоко",
    "томатна паста",
    "арахісове масло",
    "курячий бульйон",
    "молочний шоколад",
    "томатний сік",
    "тунець в олії",
    "картопля",
    "цибуля",
    "мелена кава",
    "хліб",
    "банани",
    "щось невідоме",
    "flour",
    "sugar",
    "coconut milk",
    "peanut butter",
    "tomato paste",
    "fish sauce",
    "egg noodles",
    "chicken stock",
    "canned tomatoes",
    "olive oil",
    "tuna in oil",
    "baking powder",
    "cocoa powder",
    "potatoes",
    "garlic cloves",
    "apples",
    ""
  ]
}

describe("usualPlace", () => {
  for (const [place, names] of Object.entries(usual)) {
    it(`puts these in the ${place}`, () => {
      assert.deepStrictEqual(
        names.map((name) => [name, usualPlace(name)]),
        names.map((name) => [name, place])
      )
    })
  }
})

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
const item = (index: number, name: string, place: PantryPlace) =>
  Schema.decodeUnknownSync(PantryItem)({
    id: uuid(index),
    householdId: uuid(900),
    name,
    place,
    stock: { _tag: "Staple", level: "onHand" },
    version: 1
  })

describe("proposedPlace", () => {
  const held = [item(1, "яйце", "pantry"), item(2, "яйця", "freezer")]

  it("keeps the place of a food the Pantry holds, that of exactly this name first", () => {
    assert.strictEqual(proposedPlace("Яйця", held), "freezer")
    assert.strictEqual(proposedPlace("яєць", held), "pantry")
  })

  it("is the usual place of a food it does not hold", () => {
    assert.strictEqual(proposedPlace("перепелині яйця", held), "fridge")
  })
})
