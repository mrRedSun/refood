import { assert, it } from "@effect/vitest"
import { type AgentEvent, MediaId, type RecipeImage, ingredientPosition, RecipeContent } from "@refood/domain"
import { Effect, Option, Stream, Struct, Schema } from "effect"
import type { Response } from "effect/ai"
import { readSuggestion } from "../src/index.ts"
import { inKitchenUnit, keptReasons, settled } from "../src/SuggestionRepair.ts"
import {
  borshch,
  callsTools,
  checkpointIds,
  fakeKitchen,
  finish,
  outcomes,
  says,
  scriptedModel,
  tags,
  type World,
  world,
  describeEngines
} from "./fakes.ts"
import { frittata } from "./support/frittata.ts"
import { omelette, suggest } from "./support/recipes.ts"

const photo: RecipeImage = {
  mediaId: MediaId.make("00000000-0000-4000-8000-000000000009"),
  source: "wikimediaCommons",
  license: "CC0",
  sourceUrl: Option.some("https://commons.wikimedia.org/wiki/File:Omelette.jpg"),
  author: Option.none()
}

const cardsIn = (events: readonly AgentEvent[]) => events.flatMap((event) => (event._tag === "Card" ? [event] : []))

it("keeps at most three reasons, and none that only repeats its step", () => {
  const step = (why?: unknown) => ({ title: "Fry", text: "Fry the mince in batches.", doneWhen: "Browned.", why })
  const reasons = ["A crowded pan steams.", "Fry the mince in batches", 7, "", "x".repeat(201), undefined]
  assert.deepStrictEqual(
    keptReasons([...reasons, "Dry meat browns.", "Fat carries flavour.", "One too many."].map(step)).map(
      Option.getOrNull
    ),
    ["A crowded pan steams.", null, null, null, null, null, "Dry meat browns.", "Fat carries flavour.", null]
  )
})

describeEngines("reading a suggestion", () => {
  it("counts a step's ingredients from their names", () => {
    const content = readSuggestion(omelette())
    assert.strictEqual(content._tag, "Success")
    if (content._tag === "Success") {
      assert.deepStrictEqual(
        content.success.steps[0]?.uses?.map((use) => [use.ingredient, use.amount?.unit]),
        [
          [0, "piece"],
          [1, "g"]
        ]
      )
      assert.deepStrictEqual(content.success.steps[0]?.timerSeconds, Option.some(240))
    }
  })

  it("names an unlisted ingredient a step uses, and a listed one no step uses", () => {
    const recipe = omelette()
    const wrong = readSuggestion({
      ...recipe,
      steps: recipe.steps.map((step) => ({
        ...step,
        text: "Beat the eggs and fry.",
        uses: [step.uses[0], { ingredient: "butter", quantity: 5 }]
      }))
    })
    assert.strictEqual(wrong._tag, "Failure")
    if (wrong._tag === "Failure") {
      assert.include(
        wrong.failure.problems.map((problem) => problem.message).join(" "),
        'uses "butter", which is not listed'
      )
      assert.include(
        wrong.failure.problems.map((problem) => problem.message).join(" "),
        '"salt" is listed, but no step uses it'
      )
    }
  })
})

/** What is read from the omelette with `change` applied to it. */
const read = (change: (recipe: ReturnType<typeof omelette>) => unknown) => {
  const result = readSuggestion(change(omelette()))
  if (result._tag === "Failure") {
    assert.fail(result.failure.problems.map((problem) => problem.message).join(" "))
  }
  return result.success
}

const listedIn = (content: RecipeContent) =>
  content.ingredients.map(({ amount, name }) =>
    Option.match(amount, {
      onNone: () => name,
      onSome: ({ quantity, unit }) => `${name}: ${String(quantity)} ${unit}`
    })
  )

const usedIn = (content: RecipeContent) =>
  content.steps.map((step) => (step.uses ?? []).map((use) => [use.ingredient, use.amount?.quantity]))

const step = {
  title: "Serve",
  text: "Serve with the rest.",
  minutes: 1,
  doneWhen: "On the plate.",
  uses: []
}

describeEngines("a suggestion our own rules can settle", () => {
  it("reads nulls, empty texts, stray spaces and keys, and numbers written as text", () => {
    const content = read((recipe) => ({
      ...recipe,
      title: "  Omelette ",
      locale: "en-US",
      servings: "1",
      tips: null,
      difficulty: "easy",
      ingredients: recipe.ingredients.map((ingredient) => ({ ...ingredient, note: "", group: null }))
    }))
    assert.strictEqual(content.title, "Omelette")
    assert.strictEqual(content.locale, "en")
    assert.isUndefined(content.tips)
  })

  it("reads a step's ingredients under another key, by name or as bare words", () => {
    const written = omelette().steps[0]?.uses ?? []
    for (const [key, entries] of [
      ["ingredients", written],
      ["ingredients", written.map(({ ingredient }) => ingredient)],
      ["uses", written.map(({ ingredient, quantity }) => ({ name: ingredient, quantity }))]
    ] as const) {
      const content = read((recipe) => ({
        ...recipe,
        steps: recipe.steps.map((given, index) => ({ ...given, uses: [], [key]: index === 0 ? entries : [] }))
      }))
      assert.deepStrictEqual(usedIn(content), usedIn(read((recipe) => recipe)))
    }
  })

  it("still refuses a list no step names, in its data or in its words", () => {
    const result = readSuggestion({
      ...omelette(),
      steps: [{ ...step, text: "Beat well and fry.", uses: [] }]
    })
    assert.strictEqual(result._tag, "Failure")
  })

  it("converts the units the unit rule settles, in the list and in the steps alike", () => {
    const content = read((recipe) => ({
      ...recipe,
      ingredients: [
        { name: "eggs", quantity: 2, unit: "pcs" },
        { name: "salt", quantity: 1, unit: "pinch" },
        { name: "milk", quantity: 2, unit: "tbsp" },
        { name: "garlic", quantity: 1, unit: "clove" }
      ],
      steps: [
        {
          ...recipe.steps[0],
          uses: [
            { ingredient: "eggs", quantity: 2 },
            { ingredient: "salt", quantity: 1, unit: "pinch" },
            { ingredient: "milk", quantity: 2 },
            { ingredient: "garlic", quantity: 1 }
          ]
        }
      ]
    }))
    assert.deepStrictEqual(listedIn(content), ["eggs: 2 piece", "salt: 0.5 g", "milk: 30 ml", "garlic: 1 piece"])
    assert.deepStrictEqual(usedIn(content), [
      [
        [0, 2],
        [1, 0.5],
        [2, 30],
        [3, 1]
      ]
    ])
  })

  it("settles an amount split over steps, a rounding, and an ingredient written twice", () => {
    const content = read((recipe) => ({
      ...recipe,
      ingredients: [
        { name: "butter", quantity: 10, unit: "g" },
        { name: "salt", quantity: 3, unit: "g" },
        { name: "butter", quantity: 5, unit: "g" }
      ],
      steps: [
        {
          ...recipe.steps[0],
          uses: [
            { ingredient: "butter", quantity: 10 },
            { ingredient: "salt", quantity: 2.5 }
          ]
        },
        { ...step, uses: [{ ingredient: "butter" }] }
      ]
    }))
    assert.deepStrictEqual(listedIn(content), ["butter: 15 g", "salt: 2.5 g"])
    assert.deepStrictEqual(usedIn(content), [
      [
        [0, 10],
        [1, 2.5]
      ],
      [[0, 5]]
    ])
  })

  it("lets a garnish stay out of the steps, adds poured water, and mends times and heat", () => {
    const content = read((recipe) => ({
      ...recipe,
      totalMinutes: 2,
      ingredients: [...recipe.ingredients, { name: "dill", quantity: 5, unit: "g", optional: true }],
      steps: [
        {
          ...recipe.steps[0],
          minutes: 0.5,
          heat: { level: "medium-low" },
          uses: [...(recipe.steps[0]?.uses ?? []), { ingredient: "boiling water", quantity: 500 }]
        }
      ]
    }))
    assert.strictEqual(content.totalMinutes, 4)
    assert.deepStrictEqual(content.steps[0]?.heat, { _tag: "Hob", level: "mediumLow" })
    assert.deepStrictEqual(content.steps[0]?.timerSeconds, Option.some(60))
    assert.deepStrictEqual(listedIn(content).at(-1), "boiling water: 500 ml")
  })

  it.each([
    [
      { _tag: "Oven", celsius: 200, appliance: "airFryer" },
      { _tag: "Oven", celsius: 200, appliance: "airFryer" }
    ],
    [
      { _tag: "AirFryer", celsius: 190 },
      { _tag: "Oven", celsius: 190, appliance: "airFryer" }
    ],
    [
      { _tag: "Oven", celsius: 180, appliance: "air fryer" },
      { _tag: "Oven", celsius: 180, appliance: "airFryer" }
    ],
    [
      { _tag: "Oven", celsius: 180 },
      { _tag: "Oven", celsius: 180 }
    ],
    [
      { celsius: 220, appliance: null },
      { _tag: "Oven", celsius: 220 }
    ]
  ])("keeps an air fryer as the appliance however it is written: %j", (given, kept) => {
    const content = read((recipe) => ({ ...recipe, steps: [{ ...recipe.steps[0], heat: given }] }))
    assert.deepStrictEqual<unknown>(content.steps[0]?.heat, kept)
  })

  it("does not guess: a large disagreement over two steps and an unknown unit are named by their rule", () => {
    const recipe = omelette()
    const result = readSuggestion({
      ...recipe,
      ingredients: [
        { name: "eggs", quantity: 6, unit: "piece" },
        { name: "salt", quantity: 1, unit: "handful" }
      ],
      steps: [
        ...recipe.steps,
        { ...step, text: "Fry one more egg for the top.", uses: [{ ingredient: "eggs", quantity: 1 }] }
      ]
    })
    assert.strictEqual(result._tag, "Failure")
    if (result._tag === "Failure") {
      assert.deepStrictEqual(result.failure.title, Option.some("Omelette"))
      assert.deepStrictEqual(
        result.failure.problems.map((problem) => problem.rule),
        ["unit", "amount-sum", "no-amount"]
      )
    }
  })

  it("names the field of a schema refusal, without positions or values", () => {
    const recipe = omelette()
    const result = readSuggestion({ ...recipe, steps: recipe.steps.map(Struct.omit(["doneWhen"])) })
    assert.strictEqual(result._tag, "Failure")
    if (result._tag === "Failure") {
      assert.deepStrictEqual(
        result.failure.problems.map((problem) => problem.rule),
        ["schema:steps.doneWhen"]
      )
    }
  })

  it("matches a name only when one ingredient can be meant", () => {
    assert.deepStrictEqual(ingredientPosition(["eggs, large", "salt"], "Eggs"), Option.some(0))
    assert.deepStrictEqual(ingredientPosition(["onion (red)", "onion (white)"], "onion"), Option.none())
    assert.deepStrictEqual(ingredientPosition(["peanut butter"], "butter"), Option.none())
  })

  it("leaves a unit it cannot settle as it was written", () => {
    assert.deepStrictEqual(inKitchenUnit("quince paste", { quantity: 1, unit: "tbsp" }), { quantity: 1, unit: "tbsp" })
    assert.deepStrictEqual(inKitchenUnit("flour", { quantity: 1, unit: "кг" }), { quantity: 1000, unit: "g" })
  })

  it("fills only what has one reading", () => {
    const cases = [
      [settled(undefined, "g", [5, 5]), 10, [5, 5]],
      [settled(30, "g", [undefined]), 30, [30]],
      [settled(30, "g", [undefined, undefined]), 30, [undefined, undefined]],
      [settled(400, "g", [200]), 400, [200]],
      [settled(1.5, "g", [0.5]), 1.5, [0.5]],
      [settled(3, "piece", [2]), 3, [2]],
      // Twelve eggs against six listed is a repeat; eight is a disagreement.
      [settled(6, "piece", [6, 2]), 6, [6, 2]]
    ] as const
    for (const [result, total, uses] of cases) {
      assert.deepStrictEqual(result, { total, uses, repeats: false })
    }
    assert.deepStrictEqual(settled(6, "piece", [6, 6]), { total: 6, uses: [6], repeats: true })
  })

  it("counts once what a later step names again, as in a model's own frittata", () => {
    const result = readSuggestion(frittata)
    if (result._tag === "Failure") {
      assert.fail(result.failure.problems.map((problem) => problem.message).join(" "))
    }
    const eggs = result.success.ingredients.findIndex((ingredient) => ingredient.name === "яйця")
    assert.deepStrictEqual(
      result.success.steps.map((step) =>
        (step.uses ?? []).flatMap((use) => (use.ingredient === eggs ? [Number(use.amount?.quantity)] : []))
      ),
      [[], [], [6], [], []]
    )
  })
})

describeEngines("suggesting in a turn", () => {
  it.effect("shows a card for each dish, saves nothing, and keeps them with the reply", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(suggest(omelette()), suggest(omelette("Frittata"))), says("Two ideas."))
      const { kitchen, run, threads } = world({ model })

      const events = yield* run("What can I cook?")

      assert.deepStrictEqual(
        cardsIn(events).map(({ card }) => (card._tag === "Suggestion" ? card.content.title : card._tag)),
        ["Omelette", "Frittata"]
      )
      assert.deepStrictEqual(kitchen.executed, [])
      assert.deepStrictEqual(checkpointIds(events), [])
      assert.strictEqual(threads.shown.size, 2)
      assert.strictEqual(threads.messages.at(-1)?.cards.length, 2)
    })
  )

  it.effect("tells the model what to correct and shows only the corrected dish", () =>
    Effect.gen(function* () {
      const incomplete = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const model = scriptedModel(callsTools(suggest(incomplete)), callsTools(suggest(omelette())), says("Here."))
      const { run } = world({ model })

      const events = yield* run("Supper?")

      assert.deepStrictEqual(outcomes(events), ["suggest_recipe:failed", "suggest_recipe:succeeded"])
      assert.strictEqual(cardsIn(events).length, 1)
      assert.include(model.asked[1]?.prompt, "no step uses it")
    })
  )

  it.effect("shows a dish as soon as its arguments are whole, before the answer ends", () =>
    Effect.gen(function* () {
      const written = JSON.stringify(omelette())
      const script = Stream.fromIterable<Response.StreamPartEncoded>([
        { type: "tool-params-start", id: "c1", name: "suggest_recipe" },
        { type: "tool-params-delta", id: "c1", delta: written.slice(0, 40) },
        { type: "tool-params-delta", id: "c1", delta: written.slice(40) },
        { type: "tool-params-end", id: "c1" },
        { type: "text-start", id: "t" },
        { type: "text-delta", id: "t", delta: "And there is more." },
        { type: "text-end", id: "t" },
        { type: "tool-call", id: "c1", name: "suggest_recipe", params: omelette() },
        finish("tool-calls", 10)
      ])
      const { run } = world({ model: scriptedModel(script, says("Done.")) })

      const events = yield* run("Supper?")

      assert.deepStrictEqual(tags(events).slice(0, 3), ["Writing", "Card", "TextDelta"])
      assert.strictEqual(cardsIn(events).length, 1)
    })
  )

  it.effect("adds the photo to the card shown, under its id", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(suggest(omelette())), says("Here."))
      const { run, threads } = world({ model, photo })

      const events = yield* run("Supper?")

      const cards = cardsIn(events)
      assert.strictEqual(cards.length, 2)
      assert.strictEqual(cards[0]?.id, cards[1]?.id)
      const last = threads.messages.at(-1)?.cards[0]?.card
      assert.deepStrictEqual(last?._tag === "Suggestion" ? last.photo : null, Option.some(photo))
    })
  )

  for (const [name, dishName, expected] of [
    [
      "passes the chef's plain names to the photo search",
      { en: "omelette", uk: "омлет" },
      { en: "omelette", uk: "омлет" }
    ],
    [
      "passes the chef's plainer names on, without those that cannot be used",
      { en: "cheese omelette", uk: "омлет", plainer: ["omelette", "egg", 7] },
      { en: "cheese omelette", uk: "омлет", plainer: ["omelette"] }
    ],
    ["searches by the title when the plain names are missing", undefined, {}],
    ["never refuses a Recipe for an odd plain name", { en: 7, uk: "", plainer: "omelette" }, {}]
  ] as const) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const looked: NonNullable<World["looked"]> = []
        const given = { ...omelette(), ...(dishName === undefined ? {} : { dishName }) }
        const model = scriptedModel(callsTools(suggest(given)), says("Here."))
        const { run } = world({ model, looked })

        const events = yield* run("Supper?")

        assert.deepStrictEqual(outcomes(events), ["suggest_recipe:succeeded"])
        assert.deepStrictEqual(
          looked.map(({ dish, target }) => [dish, target._tag === "Card" ? target.cardId : undefined]),
          [[{ title: omelette().title, ...expected }, cardsIn(events)[0]?.id]]
        )
      })
    )
  }
})

describeEngines("the ingredients a suggestion's sentences name", () => {
  const withStep = (text: string) =>
    read((recipe) => ({ ...recipe, steps: recipe.steps.map((given) => ({ ...given, text })) })).steps[0]?.text

  it("puts references by name or position in the stored form", () => {
    assert.strictEqual(
      withStep("Beat {{Eggs|the eggs}} with {{1|the salt}}."),
      "Beat {{0|the eggs}} with {{1|the salt}}."
    )
  })

  it("turns an amount written before a used ingredient into a reference, even a wrong one", () => {
    assert.strictEqual(withStep("Salt the pan with 3 g salt."), "Salt the pan with {{1|salt}}.")
  })

  it("never refuses a Recipe over a reference: what cannot be settled reads as plain words", () => {
    assert.strictEqual(
      withStep("Fry in {{butter|the butter}}, {{7|quickly}}, with {{salt}} and {{0|eggs}."),
      "Fry in the butter, quickly, with {{1|salt}} and eggs."
    )
  })

  it("counts a position as the model wrote its uses, when a repeated one is dropped", () => {
    const content = read((recipe) => ({
      ...recipe,
      ingredients: [...recipe.ingredients, { name: "butter", quantity: 5, unit: "g" }],
      steps: [
        recipe.steps[0],
        {
          ...step,
          text: "Pour {{0|the eggs}} over {{1|the butter}}.",
          uses: [
            { ingredient: "eggs", quantity: 2 },
            { ingredient: "butter", quantity: 5 }
          ]
        }
      ]
    }))
    assert.strictEqual(content.steps[1]?.text, "Pour the eggs over {{0|the butter}}.")
  })

  it.effect("settles the chef's own save before running it", () =>
    Effect.gen(function* () {
      const content = read((recipe) => recipe)
      const named = {
        ...Schema.encodeSync(RecipeContent)(content),
        steps: Schema.encodeSync(RecipeContent)(content).steps.map((given) => ({
          ...given,
          text: "Beat {{eggs|the eggs}} and fry."
        }))
      }
      const model = scriptedModel(callsTools(["update_recipe", { id: borshch, content: named }]), says("Saved."))
      const kitchen = fakeKitchen()
      const { run } = world({ model, kitchen })

      yield* run("Save an omelette")

      assert.include(JSON.stringify(kitchen.calls), "Beat {{0|the eggs}} and fry.")
    })
  )
})

describeEngines("ingredients a suggestion's sentences name and its uses leave out", () => {
  const unlisted = (texts: readonly string[]) =>
    readSuggestion({
      ...omelette(),
      steps: texts.map((text) => ({ ...step, text, uses: [] }))
    })

  it("are used at the step that names them, with the listed amount", () => {
    const result = unlisted(["Beat {{eggs|the eggs}}.", "Add {{salt|the salt}} to {{eggs|the eggs}}."])
    assert.strictEqual(result._tag, "Success")
    if (result._tag === "Success") {
      assert.deepStrictEqual(usedIn(result.success), [[[0, 2]], [[1, 2]]])
      assert.deepStrictEqual(
        result.success.steps.map((given) => given.text),
        ["Beat {{0|the eggs}}.", "Add {{0|the salt}} to the eggs."]
      )
    }
  })

  it("are refused when split between steps, or named nowhere, and the refusal says why", () => {
    const result = unlisted(["Beat half {{eggs|the eggs}}.", "Beat in {{eggs|the eggs}}."])
    assert.strictEqual(result._tag, "Failure")
    if (result._tag === "Failure") {
      assert.deepStrictEqual(
        result.failure.problems.map((problem) => problem.rule),
        ["unused-ingredient", "unused-ingredient"]
      )
      assert.include(result.failure.problems[0]?.message, "does not replace uses")
    }
  })

  it.effect("are used in the chef's own save too", () =>
    Effect.gen(function* () {
      const encoded = Schema.encodeSync(RecipeContent)(read((recipe) => recipe))
      const content = {
        ...encoded,
        steps: encoded.steps.map((given) => ({ ...given, text: "Fry {{eggs|the eggs}} with {{salt|salt}}.", uses: [] }))
      }
      const model = scriptedModel(callsTools(["update_recipe", { id: borshch, content }]), says("Saved."))
      const kitchen = fakeKitchen()
      const { run } = world({ model, kitchen })

      const events = yield* run("Save an omelette")

      assert.deepStrictEqual(outcomes(events), ["update_recipe:succeeded"])
      assert.include(JSON.stringify(kitchen.calls), "Fry {{0|the eggs}} with {{1|salt}}.")
    })
  )
})

describeEngines("ingredients a suggestion's plain words name and its uses leave out", () => {
  const made = (
    locale: string,
    ingredients: readonly { name: string; quantity: number; unit: string; optional?: boolean }[],
    steps: readonly { text: string; uses?: readonly { ingredient: string; quantity: number }[] }[]
  ) =>
    readSuggestion({
      ...omelette(),
      locale,
      ingredients,
      steps: steps.map(({ text, uses }) => ({ ...step, text, uses: uses ?? [] }))
    })

  const repairs = [
    {
      case: "an English name in one step, the plural for the listed singular",
      locale: "en",
      ingredients: [
        { name: "egg", quantity: 2, unit: "piece" },
        { name: "salt", quantity: 2, unit: "g" }
      ],
      steps: [{ text: "Beat the eggs with the salt and fry." }],
      used: [
        [
          [0, 2],
          [1, 2]
        ]
      ]
    },
    {
      case: "an English name of two words, beside the uses already given",
      locale: "en",
      ingredients: [
        { name: "spaghetti", quantity: 200, unit: "g" },
        { name: "olive oil", quantity: 15, unit: "ml" }
      ],
      steps: [
        { text: "Boil the spaghetti.", uses: [{ ingredient: "spaghetti", quantity: 200 }] },
        { text: "Toss with the olive oil." }
      ],
      used: [[[0, 200]], [[1, 15]]]
    },
    {
      case: "Ukrainian names in another case",
      locale: "uk",
      ingredients: [
        { name: "гречка", quantity: 200, unit: "g" },
        { name: "цибуля", quantity: 1, unit: "piece" },
        { name: "вершкове масло", quantity: 20, unit: "g" }
      ],
      steps: [{ text: "Наріжте цибулю.", uses: [] }, { text: "Зваріть гречку й додайте вершкове масло." }],
      used: [
        [[1, 1]],
        [
          [0, 200],
          [2, 20]
        ]
      ]
    }
  ] as const

  for (const repair of repairs) {
    it(`are used where they are named: ${repair.case}`, () => {
      const result = made(repair.locale, repair.ingredients, repair.steps)
      if (result._tag === "Failure") {
        assert.fail(result.failure.problems.map((problem) => problem.message).join(" "))
      }
      assert.deepStrictEqual<unknown>(usedIn(result.success), repair.used)
    })
  }

  const refusals = [
    {
      case: "named in two steps, where how much goes in each is not known",
      locale: "en",
      ingredients: [{ name: "butter", quantity: 40, unit: "g" }],
      steps: [{ text: "Melt the butter." }, { text: "Brush the pan with butter." }]
    },
    {
      case: "named only for a part of it",
      locale: "en",
      ingredients: [{ name: "butter", quantity: 40, unit: "g" }],
      steps: [{ text: "Melt half the butter." }]
    },
    {
      case: "named only inside a longer listed name",
      locale: "en",
      ingredients: [
        { name: "butter", quantity: 40, unit: "g" },
        { name: "peanut butter", quantity: 30, unit: "g" }
      ],
      steps: [{ text: "Stir in the peanut butter.", uses: [{ ingredient: "peanut butter", quantity: 30 }] }]
    },
    {
      case: "a word that only begins like the name",
      locale: "en",
      ingredients: [{ name: "salt", quantity: 2, unit: "g" }],
      steps: [{ text: "Spread the salted butter." }]
    },
    {
      case: "a Ukrainian word on another stem",
      locale: "uk",
      ingredients: [{ name: "сир", quantity: 100, unit: "g" }],
      steps: [{ text: "Додайте сирник." }]
    },
    {
      case: "an English name named by its last word only",
      locale: "en",
      ingredients: [{ name: "olive oil", quantity: 15, unit: "ml" }],
      steps: [{ text: "Heat the oil." }]
    }
  ] as const

  for (const refusal of refusals) {
    it(`are still refused when ${refusal.case}`, () => {
      const result = made(refusal.locale, refusal.ingredients, refusal.steps)
      assert.strictEqual(result._tag, "Failure")
      if (result._tag === "Failure") {
        assert.include(
          result.failure.problems.map((problem) => problem.rule),
          "unused-ingredient"
        )
      }
    })
  }

  it("gives a sole use the listed amount, and leaves one that takes a part of it refused", () => {
    const settledOne = made(
      "en",
      [{ name: "rice", quantity: 300, unit: "g" }],
      [{ text: "Boil the rice.", uses: [{ ingredient: "rice", quantity: 200 }] }]
    )
    if (settledOne._tag === "Failure") {
      assert.fail(settledOne.failure.problems.map((problem) => problem.message).join(" "))
    }
    assert.deepStrictEqual(usedIn(settledOne.success), [[[0, 300]]])
    const partly = made(
      "en",
      [{ name: "rice", quantity: 300, unit: "g" }],
      [{ text: "Boil half of the rice.", uses: [{ ingredient: "rice", quantity: 150 }] }]
    )
    assert.strictEqual(partly._tag, "Failure")
    if (partly._tag === "Failure") {
      assert.deepStrictEqual(
        partly.failure.problems.map((problem) => problem.rule),
        ["amount-sum"]
      )
    }
  })
})
