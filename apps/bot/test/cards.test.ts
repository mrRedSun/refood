import { assert, describe, it } from "@effect/vitest"
import { ChatCardId, IsoDate, MealPrepId, MediaId, RecipeContent, SilpoProductId, ToolCard } from "@refood/domain"
import { Option, Schema } from "effect"
import { cardText, offerOf, photoCaption, renderRecipeMessages, searchesText } from "../src/Card.ts"

const product = (title: string) => ({
  productId: SilpoProductId.make(title),
  title,
  price: 40,
  unit: "pcs",
  inStock: true
})

describe("the Silpo cards in Telegram", () => {
  it("list a part for each of several searches, the start of each", () => {
    const text = searchesText(
      [
        { query: Option.some("milk"), products: ["m1", "m2", "m3", "m4"].map(product) },
        { query: Option.some("eggs"), products: [product("e1")] }
      ],
      "en"
    )

    for (const part of ["milk:", "eggs:", "m3", "e1"]) {
      assert.include(text, part)
    }
    assert.notInclude(text, "m4")
  })

  it("give a cart quantity its unit", () => {
    const text = cardText(
      { _tag: "CartChange", diff: [{ productId: SilpoProductId.make("a"), from: 0, to: 0.4, unit: "kg" }] },
      "uk"
    )

    assert.include(text, "0 кг → 0,4 кг")
  })
})

describe("a MealPrep in Telegram", () => {
  const prep = {
    _tag: "MealPrep",
    mealPrepId: MealPrepId.make("00000000-0000-4000-8000-000000000002"),
    title: "Суп",
    cookOn: IsoDate.make("2027-01-10"),
    dishes: [
      { name: "Сочевичний суп", finished: true, days: [IsoDate.make("2027-01-11")], places: ["fridge"] },
      { name: "Бульйон", finished: false, days: [], places: ["freezer"] }
    ],
    handsOnMinutes: 40,
    totalMinutes: 95,
    archived: false
  } as const

  it("lists what gets made and for which days", () => {
    const text = cardText(prep, "uk")
    for (const part of ["Готування наперед: Суп", "✓ Сочевичний суп — ", "11 січ", "• Бульйон"]) {
      assert.include(text, part)
    }
  })
})

describe("a proposed cart change in Telegram", () => {
  const action = { tool: "silpo_sync_cart", input: { items: [{ productId: "tea", quantity: 2 }] } }
  const named = ToolCard.cases.CartNames.make({
    products: [{ productId: SilpoProductId.make("tea"), title: "Black tea" }]
  })

  it("names every product before its button", () => {
    const offer = offerOf(action, [{ id: ChatCardId.make("00000000-0000-4000-8000-000000000001"), card: named }], "en")

    assert.strictEqual(offer._tag, "Listed")
    assert.include(JSON.stringify(offer), "• Black tea — 2")
  })

  it("lists amount, price and total, by the piece and by weight", () => {
    const cart = {
      products: [
        {
          productId: SilpoProductId.make("tea"),
          title: "Black tea",
          offer: { weighted: false, price: 45, inStock: true },
          inCart: 0
        },
        {
          productId: SilpoProductId.make("apples"),
          title: "Apples",
          offer: { weighted: true, price: 60, inStock: true },
          inCart: 1
        }
      ]
    }
    const items = [
      { productId: "tea", quantity: 2 },
      { productId: "apples", quantity: 0.5 }
    ]
    const offer = offerOf({ tool: "silpo_sync_cart", input: { items, mode: "set" } }, [], "en", cart)
    const text = offer._tag === "Listed" ? offer.text : ""

    assert.include(text, "• add “Black tea” — 2 pcs × UAH\u00a045.00 = UAH\u00a090.00")
    assert.include(text, "• Apples — 1 kg → 0.5 kg × UAH\u00a060.00 per kg = UAH\u00a030.00")
    assert.include(text, "≈ UAH\u00a0120.00")
  })

  it("gets no button while a product has no name", () => {
    assert.strictEqual(offerOf(action, [], "uk")._tag, "Unnamed")
  })
})

describe("the caption of a Pixabay photo", () => {
  it("names the photographer and links the word Pixabay to the photo's page", () => {
    const caption = photoCaption(
      "Borscht",
      {
        mediaId: MediaId.make("8d7a1c52-19b7-4f0e-9a43-2d3b6c5e7f10"),
        source: "pixabay",
        license: "Pixabay",
        sourceUrl: "https://pixabay.com/photos/invented-11/?a=1&b=2",
        author: "Invented <Photographer>"
      },
      "uk"
    )

    assert.strictEqual(
      caption,
      '<b>Borscht</b>\nФото: Invented &lt;Photographer&gt; · <a href="https://pixabay.com/photos/invented-11/?a=1&amp;b=2">Pixabay</a>'
    )
  })
})

describe("a Recipe's steps in Telegram", () => {
  const withHeat = (heat: object) =>
    Schema.decodeUnknownSync(RecipeContent)({
      title: "Крильця",
      locale: "uk",
      servings: 2,
      ingredients: [
        { name: "Крильця", amount: { quantity: 600, unit: "g" }, confidence: null, grams: null, nutrition: null }
      ],
      steps: [{ text: "Запекти крильця.", timerSeconds: 1200, heat }]
    })

  it("name the air fryer, and the oven and the hob as before", () => {
    const shown = (heat: object, locale: "en" | "uk") =>
      renderRecipeMessages(withHeat(heat), locale, () => Option.none()).join("\n")
    assert.include(shown({ _tag: "Oven", celsius: 200, appliance: "airFryer" }, "uk"), "аерогриль 200 °C")
    assert.include(shown({ _tag: "Oven", celsius: 200, appliance: "airFryer" }, "en"), "air fryer 200 °C")
    assert.include(shown({ _tag: "Oven", celsius: 180 }, "uk"), "духовка 180 °C")
    assert.notInclude(shown({ _tag: "Oven", celsius: 180 }, "uk"), "аерогриль")
  })
})
