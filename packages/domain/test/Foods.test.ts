import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { referenceFoods, referenceList } from "../src/index.ts"
import common from "./fixtures/common-ingredients.json" with { type: "json" }

const idOf = (name: string, note?: string): string =>
  Option.match(referenceFoods(note === undefined ? { name } : { name, note }), {
    onNone: () => "none",
    onSome: ({ food }) => food.id
  })

const approximate = (name: string, note?: string): boolean =>
  Option.exists(referenceFoods(note === undefined ? { name } : { name, note }), ({ assumed }) => assumed)

describe("food matching", () => {
  it.each([
    // Case, word order and endings.
    ["Куряче Філе", "chicken-breast"],
    ["філе куряче", "chicken-breast"],
    ["курячого філе", "chicken-breast"],
    ["яєць", "egg"],
    ["Eggs", "egg"],
    ["цибуля ріпчаста", "onion"],
    ["ріпчастої цибулі", "onion"],
    ["tomatoes", "tomato"],
    // Words that leave the food the same.
    ["свіжий кріп", "dill"],
    ["цибуля, дрібно нарізана", "onion"],
    ["finely diced onion", "onion"],
    ["великі яйця", "egg"],
    ["сіль за смаком", "salt"],
    ["fresh basil", "basil"],
    // Words that make it another food are named.
    ["сир кисломолочний 5%", "cottage-cheese-5"],
    ["кисломолочний сир 9 %", "cottage-cheese-9"],
    ["молоко 2,5%", "milk-25"],
    ["молоко 3,2%", "milk-32"],
    ["рис сухий", "rice"],
    ["варений рис", "rice-cooked"],
    ["куряче стегно", "chicken-thigh"],
    ["філе курячого стегна", "chicken-thigh-fillet"],
    ["сушений кріп", "dried-dill"],
    ["свіжі дріжджі", "fresh-yeast"],
    ["fresh pasta", "fresh-pasta"],
    ["перець болгарський", "bell-pepper"],
    ["чорний перець", "black-pepper"],
    ["мелений імбир", "ground-ginger"],
    ["гречка", "buckwheat"],
    ["сметана 20%", "sour-cream-20"],
    ["ряжанка", "ryazhanka"],
    ["chicken breast fillet", "chicken-breast"],
    ["boneless skinless chicken thighs", "chicken-thigh-fillet"]
  ])("reads %s as %s", (name, id) => {
    assert.strictEqual(idOf(name), id)
  })

  it.each([
    // Another fat content, cut or state than any listed.
    "сир кисломолочний 18%",
    "молоко 6%",
    "копчене куряче філе",
    "варене куряче філе",
    "smoked chicken breast",
    "fried rice",
    "canned chicken",
    "dried mushrooms",
    "сушені гриби",
    // A name that holds another's words and more.
    "кокосовий йогурт",
    "рисовий оцет",
    "мигдальне молоко",
    "almond milk",
    "sweet potato starch",
    "яблучне пюре",
    // Too open to name one food.
    "сир",
    "вершки",
    "м'ясо",
    "фарш",
    "cheese",
    "cream",
    "ковбаса",
    // Two foods on one line.
    "олія або вершкове масло",
    "butter or oil"
  ])("matches nothing for %s", (name) => {
    assert.strictEqual(idOf(name), "none")
  })

  it("marks a name that leaves the variety open", () => {
    for (const name of ["молоко", "milk", "сметана", "рис", "свинина", "сир кисломолочний", "твердий сир"]) {
      assert.isTrue(approximate(name), name)
    }
    for (const name of ["яйця", "цибуля", "рис сухий", "молоко 2.5%"]) {
      assert.isFalse(approximate(name), name)
    }
  })

  it("does not count a dry food that the note says is cooked", () => {
    assert.strictEqual(idOf("рис", "відварний"), "none")
    assert.strictEqual(idOf("spaghetti", "cooked"), "none")
    assert.strictEqual(idOf("гречка", "готова"), "none")
    // An instruction to cook it is not a state.
    assert.strictEqual(idOf("рис", "промити й відварити"), "rice")
    assert.isTrue(approximate("куряче філе", "відварене"))
  })

  it("finds every food by each of its own names", () => {
    const wrong = referenceList.flatMap((food) =>
      [...food.en, ...food.uk, ...(food.assumed ?? [])]
        .filter((name) => idOf(name) !== food.id)
        .map((name) => `${food.id}: "${name}" finds ${idOf(name)}`)
    )
    assert.deepStrictEqual(wrong, [])
  })

  it("knows at least 80 percent of the common ingredient names", () => {
    const unknown = common.filter((name) => idOf(name) === "none")
    assert.strictEqual(common.length, 65)
    assert.isAtLeast((common.length - unknown.length) / common.length, 0.8, unknown.join(", "))
  })
})

/**
 * Foods whose energy is not what 4 kcal per gram of protein and carbohydrate and 9 per gram of fat
 * give: much of a spice's or a bran's carbohydrate is fibre, and alcohol and acids have energy of
 * their own.
 */
const otherwise = new Set([
  // Fibre.
  ...["lemon-zest", "oat-bran", "cocoa", "black-pepper", "pepper", "allspice", "paprika", "cayenne", "cinnamon"],
  ...["cloves", "coriander-seed", "curry", "oregano", "dried-basil", "thyme", "bay-leaf", "dried-dill"],
  // Alcohol.
  ...["vanilla-extract", "white-wine", "red-wine", "beer"],
  // Its acids' salts are counted as carbohydrate and give little energy.
  "baking-powder"
])

describe("reference figures", () => {
  it("has one entry per id", () => {
    assert.strictEqual(new Set(referenceList.map((food) => food.id)).size, referenceList.length)
  })

  it("has energy that agrees with protein, fat and carbohydrate", () => {
    const wrong = referenceList.flatMap(({ id, per100g: { kcal, proteinG, fatG, carbsG } }) => {
      const sum = 4 * proteinG + 9 * fatG + 4 * carbsG
      const margin = Math.max(20, 0.2 * sum)
      return proteinG + fatG + carbsG > 101 || (!otherwise.has(id) && Math.abs(kcal - sum) > margin)
        ? [`${id}: ${String(kcal)} kcal against ${String(Math.round(sum))}`]
        : []
    })
    assert.deepStrictEqual(wrong, [])
  })
})
