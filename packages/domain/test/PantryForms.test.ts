import { assert, describe, it } from "@effect/vitest"
import { Option, Result, Schema } from "effect"
import {
  AggregateVersion,
  coverFromPantry,
  HouseholdId,
  Ingredient,
  matchNames,
  NamedPantryChange,
  PantryChange,
  PantryItem,
  PantryItemId,
  planPantry,
  PositiveQuantity,
  resolvePantryChanges,
  ShoppingNeed,
  usedInCooking
} from "../src/index.ts"

// A food's names in several forms. Every form of a row is the same food as every other one.
const ukrainian: readonly (readonly string[])[] = [
  ["яйце", "Яйця", "яєць"],
  ["помідор", "помідори", "помідорів"],
  ["огірок", "огірки", "огірків"],
  ["перець", "перцю", "перці", "перців"],
  ["сіль", "солі", "сіллю"],
  ["цибуля", "цибулі", "цибуль"],
  ["картопля", "картоплі", "картопель"],
  ["морква", "моркви", "моркву"],
  ["капуста", "капусти", "капусту"],
  ["яблуко", "яблука", "яблук"],
  ["банан", "банани", "бананів"],
  ["лимон", "лимони", "лимонів", "лимона"],
  ["апельсин", "апельсини", "апельсинів"],
  ["груша", "груші", "груш"],
  ["слива", "сливи", "слив"],
  ["вишня", "вишні", "вишень"],
  ["ягода", "ягоди", "ягід"],
  ["гриб", "гриби", "грибів"],
  ["баклажан", "баклажани", "баклажанів"],
  ["кабачок", "кабачки", "кабачків"],
  ["буряк", "буряки", "буряків"],
  ["горіх", "горіхи", "горіхів"],
  ["горошок", "горошку"],
  ["квасоля", "квасолі", "квасоль"],
  ["сочевиця", "сочевиці"],
  ["молоко", "молока"],
  ["борошно", "борошна"],
  ["масло", "масла"],
  ["м'ясо", "м’яса", "мʼясо"],
  ["сир", "сиру", "сири"],
  ["рис", "рису"],
  ["мед", "меду"],
  ["цукор", "цукру"],
  ["оцет", "оцту"],
  ["сік", "соку", "соки"],
  ["кріп", "кропу"],
  ["чай", "чаю"],
  ["соя", "сої"],
  ["олія", "олії"],
  ["часник", "часнику"],
  ["хліб", "хліба"],
  ["вершки", "вершків"],
  ["кава", "кави", "каву"],
  ["куряче філе", "курячого філе", "Філе куряче"],
  ["червона цибуля", "червоної цибулі"],
  ["вершкове масло", "вершкового масла"],
  ["оливкова олія", "оливкової олії"],
  ["сухий кріп", "сухого кропу"],
  ["курячі стегна", "курячих стегон"],
  ["креветки", "креветок"],
  ["оливки", "оливок"],
  ["печериці", "печериць"],
  ["волоський горіх", "волоські горіхи"],
  ["болгарський перець", "болгарські перці"]
]

const english: readonly (readonly string[])[] = [
  ["egg", "Eggs"],
  ["tomato", "tomatoes"],
  ["potato", "potatoes"],
  ["cucumber", "cucumbers"],
  ["onion", "onions"],
  ["carrot", "carrots"],
  ["lemon", "lemons"],
  ["apple", "apples"],
  ["banana", "bananas"],
  ["pea", "peas"],
  ["peach", "peaches"],
  ["radish", "radishes"],
  ["cherry", "cherries"],
  ["strawberry", "strawberries"],
  ["anchovy", "anchovies"],
  ["mango", "mangoes", "mangos"],
  ["avocado", "avocados"],
  ["olive", "olives"],
  ["grape", "grapes"],
  ["orange", "oranges"],
  ["date", "dates"],
  ["clove", "cloves"],
  ["oat", "oats"],
  ["nut", "nuts"],
  ["pie", "pies"],
  ["cookie", "cookies"],
  ["brioche", "brioches"],
  ["chili", "chilies", "chillies"],
  ["bay leaf", "bay leaves"],
  ["loaf", "loaves"],
  ["chickpea", "chickpeas"],
  ["mushroom", "mushrooms"],
  ["green bean", "green beans"],
  ["chicken thigh", "chicken thighs"],
  ["bell pepper", "bell peppers"]
]

// Different foods. A wrong "same" changes an amount, so none of these may be one.
const different: readonly (readonly [string, string])[] = [
  ["сир", "сирок"],
  ["сир", "сирки"],
  ["м'ясо", "м'ята"],
  ["сливи", "сливки"],
  ["вершки", "верх"],
  ["вершки", "вершок"],
  ["рис", "риба"],
  ["рис", "рись"],
  ["кава", "кавун"],
  ["горіх", "горох"],
  ["мак", "мака"],
  ["молоко", "молоки"],
  ["сік", "сіль"],
  ["сало", "салат"],
  ["олія", "оливки"],
  ["олія", "олива"],
  ["лимон", "лимонад"],
  ["манка", "манго"],
  ["крупа", "кріп"],
  ["яйця", "яєчня"],
  ["перець", "персик"],
  ["печінка", "печиво"],
  ["ріпа", "ріпак"],
  ["кропива", "кріп"],
  ["напій", "напа"],
  ["паста", "пастила"],
  ["мед", "медовик"],
  ["зелень", "зелений"],
  ["корж", "кориця"],
  ["курка", "курага"],
  ["маслини", "масло"],
  ["горошок", "горох"],
  ["перець чорний", "перець червоний"],
  ["мука", "мак"],
  ["вода", "водорості"],
  ["оливки", "олива"],
  ["mint", "mints"],
  ["oat", "goat"],
  ["pea", "peach"],
  ["peas", "pears"],
  ["pepper", "peppers"],
  ["green", "greens"],
  ["corn", "cornet"],
  ["ham", "hams hock"],
  ["rice", "ice"],
  ["date", "data"],
  ["bass", "bas"],
  ["hummus", "humus"],
  ["pie", "py"]
]

const partial: readonly (readonly [string, string])[] = [
  ["червона цибуля", "цибуля"],
  ["червоної цибулі", "цибуля"],
  ["куряче філе", "філе"],
  ["cherry tomatoes", "tomato"]
]

describe("matchNames across a food's forms", () => {
  for (const forms of [...ukrainian, ...english]) {
    it(forms.join(" = "), () => {
      for (const left of forms) {
        for (const right of forms) {
          assert.strictEqual(matchNames(left, right), "same", `${left} / ${right}`)
        }
      }
    })
  }

  for (const [left, right] of different) {
    it(`${left} is not ${right}`, () => {
      assert.notStrictEqual(matchNames(left, right), "same")
      assert.notStrictEqual(matchNames(right, left), "same")
    })
  }

  for (const [left, right] of partial) {
    it(`${left} only shares words with ${right}`, () => {
      assert.strictEqual(matchNames(left, right), "partial")
    })
  }
})

const uuid = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`
const item = (index: number, name: string, quantity: number) =>
  Schema.decodeUnknownSync(PantryItem)({
    id: uuid(index),
    householdId: HouseholdId.make(uuid(900)),
    name,
    place: "fridge",
    stock: { _tag: "Measured", amount: { quantity, unit: "piece" } },
    version: AggregateVersion.make(3)
  })

describe("the Pantry with another form of a name", () => {
  const eggs = item(1, "яйце", 10)

  it("covers a need of three Яйця with ten яйце", () => {
    const need = Schema.decodeUnknownSync(ShoppingNeed)({ name: "Яйця", amount: { quantity: 3, unit: "piece" } })
    assert.deepStrictEqual(
      coverFromPantry([need], [eggs]).map((line) => line.home?._tag),
      ["Covered"]
    )
  })

  it("offers them in cooking", () => {
    const ingredient = Schema.decodeUnknownSync(Ingredient)({
      name: "Яйця",
      amount: { quantity: 3, unit: "piece" },
      confidence: null,
      grams: null,
      nutrition: null
    })
    assert.deepStrictEqual(
      usedInCooking([ingredient], [eggs]).map((used) => [used.match, Option.getOrNull(used.quantity)]),
      [["clear", PositiveQuantity.make(3)]]
    )
  })

  it("takes a change to the item of exactly that name, of two forms already saved", () => {
    const both = [eggs, { ...item(2, "яйця", 4), place: "pantry" as const }]
    const remove = Schema.decodeUnknownSync(NamedPantryChange)({ _tag: "Remove", name: "Яйця", place: null })
    const [change] = Result.getOrThrow(resolvePantryChanges(both, [remove]))
    assert.deepStrictEqual(change?._tag === "Remove" && change.itemId, PantryItemId.make(uuid(2)))
  })
})

describe("the name of a new item", () => {
  const created = (name: string) =>
    Result.getOrThrow(
      planPantry(
        [],
        [
          Schema.decodeUnknownSync(PantryChange)({
            _tag: "Add",
            name,
            stock: { _tag: "Staple", level: "onHand" }
          })
        ]
      )
    ).map((write) => write._tag === "Create" && write.fields.name)

  it("starts with a capital letter", () => {
    assert.deepStrictEqual(created("яйця"), ["Яйця"])
    assert.deepStrictEqual(created("є-молоко"), ["Є-молоко"])
    assert.deepStrictEqual(created("«моцарела»"), ["«Моцарела»"])
    assert.deepStrictEqual(created("2% milk"), ["2% milk"])
  })
})
