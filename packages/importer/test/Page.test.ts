import { assert, describe, it } from "@effect/vitest"
import { Option } from "effect"
import { decodeEntities, declaredCharset, jsonLdBlocks, mainText } from "../src/Html.ts"
import { parseIngredientLine, readQuantity } from "../src/IngredientLine.ts"
import { findPageRecipe, isComplete, parseIsoDuration, parseLanguage, parseYield } from "../src/JsonLd.ts"
import { emptyPage, graphPage, incompletePage, plainPage, ukrainianPage } from "./fixtures.ts"

const amountOf = (line: string) => {
  const parsed = parseIngredientLine(line)
  return parsed === undefined
    ? undefined
    : {
        name: parsed.name,
        amount: Option.getOrUndefined(
          Option.map(parsed.amount, (amount) => `${String(amount.quantity)} ${amount.unit}`)
        )
      }
}

describe("Html", () => {
  it("decodes numeric and common named references, and leaves unknown ones", () => {
    assert.strictEqual(
      decodeEntities("Salt &amp; pepper &#8211; &#x431;&quot;&nbsp;&bogus;"),
      'Salt & pepper – б" &bogus;'
    )
    assert.strictEqual(decodeEntities("&#0;&#xD800;&#1114112;"), "")
  })

  it("finds JSON-LD blocks whatever the attribute order, case or CDATA wrapper", () => {
    const html = `<SCRIPT id="a" TYPE='application/ld+json'>{"a":1}</SCRIPT>
      <script>var x = 1</script>
      <script type="application/ld+json">/* <![CDATA[ */{"b":2}/* ]]> */</script>
      <script type="application/ld+json">{"c":3}`
    assert.deepStrictEqual(jsonLdBlocks(html), ['{"a":1}', '{"b":2}', '{"c":3}'])
  })

  it("reads the main text without scripts, styles, navigation, footers or comments", () => {
    const text = mainText(incompletePage)
    assert.include(text, "Oat flapjacks")
    assert.include(text, "Stir in the oats and bake for 20 minutes at 180 °C.")
    assert.notInclude(text, "tracking")
    assert.notInclude(text, "color")
    assert.notInclude(text, "Home · Recipes")
    assert.notInclude(text, "©")
    assert.notInclude(mainText(plainPage), "comment")
    assert.deepStrictEqual(text.split("\n").slice(0, 2), ["Oat flapjacks", "250 g oats"])
  })

  it("survives an unclosed element", () => {
    assert.strictEqual(mainText("<p>before</p><script>never closed"), "before")
  })

  it("reads a charset declared in a meta tag", () => {
    assert.strictEqual(
      declaredCharset('<meta http-equiv="Content-Type" content="text/html; charset=Windows-1251">'),
      "windows-1251"
    )
    assert.strictEqual(declaredCharset('<meta charset="utf-8">'), "utf-8")
    assert.isUndefined(declaredCharset("<title>x</title>"))
  })
})

describe("parseIngredientLine", () => {
  it.each([
    ["200 g pearl barley", "pearl barley", "200 g"],
    ["1 1/2 cups frozen peas", "frozen peas", "1.5 cup"],
    ["½ tsp chilli flakes", "chilli flakes", "0.5 tsp"],
    ["1½ tbsp. olive oil", "olive oil", "1.5 tbsp"],
    ["1 cup (240 ml) milk", "milk", "240 ml"],
    ["400g (14oz) chopped tomatoes", "chopped tomatoes", "400 g"],
    ["2 eggs", "eggs", "2 piece"],
    ["2-3 cloves garlic", "cloves garlic", "2 piece"],
    ["8 oz cheddar", "cheddar", "227 g"],
    ["1 lb carrots", "carrots", "454 g"],
    ["8 fl oz milk", "milk", "237 ml"],
    ["1,5 кг борошна", "борошна", "1.5 kg"],
    ["200 мл води", "води", "200 ml"],
    ["2 ст. л. цукру", "цукру", "2 tbsp"],
    ["1 ч.л. солі", "солі", "1 tsp"],
    ["1 склянка молока", "молока", "1 glass"],
    ["Борошно — 500 г", "Борошно", "500 g"],
    ["Картопля: 1 кг", "Картопля", "1 kg"],
    ["Цибуля — 2 шт.", "Цибуля", "2 piece"],
    ["3 лимони", "лимони", "3 piece"],
    ["2 garlic bulbs", "garlic bulbs", "2 piece"]
  ])("reads %s", (line, name, amount) => {
    assert.deepStrictEqual(amountOf(line), { name, amount })
  })

  it.each([
    ["Salt to taste", "Salt to taste"],
    ["Сіль за смаком", "Сіль за смаком"],
    ["a pinch of nutmeg", "a pinch of nutmeg"]
  ])("states no amount for %s", (line, name) => {
    assert.deepStrictEqual(amountOf(line), { name, amount: undefined })
  })

  it("drops an amount outside the domain's bounds rather than inventing one", () => {
    assert.deepStrictEqual(amountOf("2000000 kg sugar"), { name: "sugar", amount: undefined })
    assert.isUndefined(parseIngredientLine("   "))
  })

  it("reads written quantities", () => {
    assert.strictEqual(readQuantity("3"), 3)
    assert.strictEqual(readQuantity("0,25"), 0.25)
    assert.strictEqual(readQuantity("3/4"), 0.75)
    assert.strictEqual(readQuantity("2 1/4"), 2.25)
    assert.isUndefined(readQuantity("1/0"))
  })
})

describe("JSON-LD", () => {
  it("reads a complete Recipe from @graph without a model", () => {
    const recipe = Option.getOrThrow(findPageRecipe(graphPage))
    assert.isTrue(isComplete(recipe))
    assert.deepStrictEqual(recipe.title, Option.some("Lemon barley & pea salad"))
    assert.deepStrictEqual(recipe.locale, Option.some("en"))
    assert.deepStrictEqual(recipe.servings, Option.some(4))
    assert.deepStrictEqual(
      recipe.ingredients.map((ingredient) => ingredient.name),
      ["pearl barley", "frozen peas", "lemons", "Salt to taste", "chilli flakes"]
    )
    assert.isTrue(recipe.ingredients.every((ingredient) => Option.isNone(ingredient.confidence)))
    assert.deepStrictEqual(
      recipe.steps.map((step) => [step.text, Option.getOrNull(step.timerSeconds)]),
      [
        ["Rinse the barley.", null],
        ["Simmer for 30 minutes.", 1800],
        ["Fold in the peas and lemon juice.", null]
      ]
    )
  })

  it("reads a Ukrainian Recipe with name-first lines and HTML instructions", () => {
    const recipe = Option.getOrThrow(findPageRecipe(ukrainianPage))
    assert.isTrue(isComplete(recipe))
    assert.deepStrictEqual(recipe.servings, Option.some(6))
    assert.deepStrictEqual(recipe.locale, Option.none())
    assert.deepStrictEqual(
      recipe.steps.map((step) => step.text),
      ["Замісіть тісто.", "Зваріть картоплю і зробіть пюре.", "Зліпіть вареники."]
    )
    assert.deepStrictEqual(
      recipe.ingredients.map((ingredient) => [ingredient.name, Option.getOrNull(ingredient.amount)?.unit ?? null]),
      [
        ["Борошно", "g"],
        ["Картопля", "g"],
        ["Цибуля", "piece"],
        ["Сіль за смаком", null],
        ["води", "ml"]
      ]
    )
  })

  it("keeps the description, times and equipment the page states, and nothing it does not", () => {
    const html = `<script type="application/ld+json">{"@type": "Recipe", "name": "Flatbread",
      "description": "<p>Soft and quick.</p>", "prepTime": "PT10M", "cookTime": "PT1H", "totalTime": "PT1H10M",
      "tool": [{"@type": "HowToTool", "name": "Frying pan, 28 cm"}, "Rolling pin"],
      "recipeIngredient": ["200 g flour"], "recipeInstructions": ["Knead."]}</script>`
    const recipe = Option.getOrThrow(findPageRecipe(html))
    assert.deepStrictEqual(recipe.details, {
      description: "Soft and quick.",
      prepMinutes: 10,
      cookMinutes: 60,
      totalMinutes: 70,
      equipment: ["Frying pan, 28 cm", "Rolling pin"]
    })
    assert.deepStrictEqual(Option.getOrThrow(findPageRecipe(ukrainianPage)).details, {})
  })

  it("converts cups and ounces, keeping the page's words and marking the estimate", () => {
    const html = `<script type="application/ld+json">{"@type": "Recipe", "name": "Mix",
      "recipeIngredient": ["1 cup flour", "8 oz cheddar", "1 cup (240 ml) milk", "1 cup frozen peas", "2 eggs"]}</script>`
    const recipe = Option.getOrThrow(findPageRecipe(html))
    assert.deepStrictEqual(
      recipe.ingredients.map((ingredient) => [
        ingredient.name,
        Option.getOrNull(Option.map(ingredient.amount, (amount) => `${String(amount.quantity)} ${amount.unit}`)),
        ingredient.asWritten ?? null,
        Option.getOrNull(Option.map(ingredient.confidence, (confidence) => confidence._tag))
      ]),
      [
        ["flour", "133 g", "1 cup", "Estimated"],
        ["cheddar", "227 g", "8 oz", "Estimated"],
        ["milk", "240 ml", "1 cup", null],
        ["frozen peas", "1 cup", null, null],
        ["eggs", "2 piece", null, null]
      ]
    )
  })

  it("marks a Recipe without a method as incomplete", () => {
    const recipe = Option.getOrThrow(findPageRecipe(incompletePage))
    assert.isFalse(isComplete(recipe))
    assert.strictEqual(recipe.ingredients.length, 3)
    assert.strictEqual(recipe.steps.length, 0)
  })

  it("finds nothing on a page without JSON-LD, or with JSON-LD that does not parse", () => {
    assert.isTrue(Option.isNone(findPageRecipe(plainPage)))
    assert.isTrue(Option.isNone(findPageRecipe(emptyPage)))
    assert.isTrue(
      Option.isNone(findPageRecipe('<script type="application/ld+json">{"@type": "Recipe", name: broken</script>'))
    )
  })

  it("prefers the Recipe that states the most", () => {
    const html = `<script type="application/ld+json">[
      {"@type": "Recipe", "name": "Related", "recipeIngredient": ["1 egg"]},
      {"@type": "Recipe", "name": "Main", "recipeIngredient": ["1 egg", "2 g salt"], "recipeInstructions": ["Boil."]}
    ]</script>`
    assert.deepStrictEqual(
      Option.flatMap(findPageRecipe(html), (recipe) => recipe.title),
      Option.some("Main")
    )
  })

  it("reads ItemList instructions and a Recipe under mainEntity", () => {
    const html = `<script type="application/ld+json">{"@type": "WebPage", "mainEntity": {"@type": "https://schema.org/Recipe",
      "name": "Toast", "recipeIngredient": "1 slice bread",
      "recipeInstructions": {"@type": "ItemList", "itemListElement": [{"@type": "ListItem", "item": {"@type": "HowToStep", "text": "Toast it."}}]}}}</script>`
    const recipe = Option.getOrThrow(findPageRecipe(html))
    assert.deepStrictEqual(
      recipe.steps.map((step) => step.text),
      ["Toast it."]
    )
    assert.strictEqual(recipe.ingredients.length, 1)
  })

  it.each([
    ["PT45M", 2700],
    ["PT1H30M", 5400],
    ["P0DT0H20M", 1200],
    ["PT1.5H", 5400],
    ["P1D", 86400],
    ["PT90S", 90]
  ])("reads the duration %s", (text, seconds) => {
    assert.deepStrictEqual(parseIsoDuration(text), Option.some(seconds))
  })

  it.each(["PT0M", "P1M", "PT", "45 minutes", "", "P"])("does not read %s as a duration", (text) => {
    assert.isTrue(Option.isNone(parseIsoDuration(text)))
  })

  it("reads yields and languages", () => {
    assert.deepStrictEqual(parseYield(8), Option.some(8))
    assert.deepStrictEqual(parseYield(["Serves", "6 people"]), Option.some(6))
    assert.deepStrictEqual(parseYield("0"), Option.none())
    assert.deepStrictEqual(parseYield("500 servings"), Option.none())
    assert.deepStrictEqual(parseLanguage("uk-UA"), Option.some("uk"))
    assert.deepStrictEqual(parseLanguage("de"), Option.none())
  })
})
