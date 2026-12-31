import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  addNamedUses,
  applyRecipeText,
  linkStepReferences,
  rewrittenStep,
  RecipeContent,
  scaleRecipe,
  Servings,
  stepSentence,
  stepWords,
  usesFromMentions,
  type WrittenAmounts
} from "../src/index.ts"

type Use = readonly [ingredient: number, quantity?: number, unit?: string]

const line = (name: string, quantity: number, unit: string) => ({
  name,
  amount: { quantity, unit },
  confidence: null,
  grams: null,
  nutrition: null
})

const pantry = [
  line("Вершкове масло", 20, "g"),
  line("Борошно", 30, "g"),
  line("Яйце", 2, "piece"),
  line("Unsalted butter", 50, "g"),
  line("Sugar", 100, "g"),
  line("Powdered sugar", 10, "g")
]

const recipe = (...steps: readonly (readonly [text: string, ...uses: Use[]])[]): RecipeContent =>
  Schema.decodeUnknownSync(RecipeContent)({
    title: "Соус",
    locale: "uk",
    servings: 2,
    ingredients: pantry,
    steps: steps.map(([text, ...uses]) => ({
      text,
      timerSeconds: null,
      uses: uses.map(([ingredient, quantity, unit]) => ({
        ingredient,
        ...(quantity === undefined ? {} : { amount: { quantity, unit: unit ?? "g" } })
      }))
    }))
  })

const linked = (text: string, uses: readonly Use[], amounts: WrittenAmounts = "settled"): string =>
  linkStepReferences(recipe([text, ...uses]), amounts).steps[0]?.text ?? ""

describe("linkStepReferences", () => {
  const butter: readonly Use[] = [
    [0, 20],
    [1, 30]
  ]

  it("turns references written by name into the stored form", () => {
    assert.strictEqual(
      linked("Розтопіть {{Вершкове масло|масла}} і всипте {{борошно}}.", butter),
      "Розтопіть {{0|масла}} і всипте {{1|борошно}}."
    )
    assert.strictEqual(linked("Всипте {{1|борошна}}.", butter), "Всипте {{1|борошна}}.")
  })

  it("leaves the words of a reference that names no use of the step", () => {
    for (const [text, expected] of [
      ["Додайте {{Яйце|яйця}}.", "Додайте яйця."],
      ["Додайте {{7|яйця}}.", "Додайте яйця."],
      ["Додайте {{сметана}}.", "Додайте сметана."]
    ] as const) {
      assert.strictEqual(linked(text, butter), expected)
    }
  })

  it("replaces a written amount of a used ingredient, even a wrong one that can mean only it", () => {
    assert.strictEqual(linked("Розтопіть 30 г масла.", butter), "Розтопіть {{0|масла}}.")
    assert.strictEqual(linked("Розтопіть 20 г вершкового масла.", butter), "Розтопіть {{0|вершкового масла}}.")
    assert.strictEqual(linked("Whisk 2 eggs.", [[2, 2, "piece"]]), "Whisk 2 eggs.")
    assert.strictEqual(linked("Збийте 2 яйця.", [[2, 2, "piece"]]), "Збийте {{0|яйця}}.")
    assert.strictEqual(linked("Add 50 g of butter.", [[3, 50]]), "Add {{0|butter}}.")
  })

  it("removes an amount written before a reference", () => {
    assert.strictEqual(linked("Розтопіть 30 г {{Вершкове масло|масла}}.", butter), "Розтопіть {{0|масла}}.")
  })

  it("leaves what is not unambiguous", () => {
    for (const text of [
      // A portion, not the whole.
      "Покладіть по 10 г масла.",
      "Додайте ще 5 г масла.",
      // Two mentions: which is the list's amount is not known.
      "Додайте 5 г масла, а потім 15 г масла.",
      // Another unit, a range, an unknown name, a time.
      "Влийте 20 мл масла.",
      "Додайте 10-20 г масла.",
      "Додайте 20 г сметани.",
      "Готуйте 2 хвилини."
    ]) {
      assert.strictEqual(linked(text, butter), text)
    }
    // "Sugar" is listed too and fits better, so it is not the step's powdered sugar.
    assert.strictEqual(linked("Add 20 g sugar.", [[5, 10]]), "Add 20 g sugar.")
  })

  it("replaces only an equal amount when the ingredient is split over steps", () => {
    const split = linkStepReferences(
      recipe(["Всипте 15 г борошна.", [1, 10]], ["Додайте 20 г борошна.", [1, 20]]),
      "settled"
    )
    assert.deepStrictEqual(
      split.steps.map((step) => step.text),
      ["Всипте 15 г борошна.", "Додайте {{0|борошна}}."]
    )
  })

  it("replaces only an equal amount, or none, when told to", () => {
    assert.strictEqual(linked("Розтопіть 30 г масла.", butter, "equal"), "Розтопіть 30 г масла.")
    assert.strictEqual(linked("Розтопіть 20 г масла.", butter, "equal"), "Розтопіть {{0|масла}}.")
    assert.strictEqual(linked("Розтопіть 30 г {{0|масла}}.", butter, "equal"), "Розтопіть 30 г масла.")
  })

  it("returns the same content when there is nothing to change, and settles in one pass", () => {
    const content = recipe(["Помішуйте.", [0, 20]])
    assert.strictEqual(linkStepReferences(content, "settled"), content)
    const once = linkStepReferences(recipe(["Розтопіть 30 г {{масла}}.", [0, 20]]), "settled")
    assert.strictEqual(linkStepReferences(once, "settled"), once)
  })
})

describe("an amount written after the words", () => {
  const butter: readonly Use[] = [
    [0, 20],
    [1, 30]
  ]

  it("gives way to the Recipe's, after a reference or a plain name", () => {
    assert.strictEqual(linked("Розтопіть {{0|масло}} (30 г) і все.", butter), "Розтопіть {{0|масло}} і все.")
    assert.strictEqual(linked("Розтопіть {{0|масло}}, 20 г.", butter), "Розтопіть {{0|масло}}.")
    assert.strictEqual(linked("Розтопіть масло (20 г).", butter), "Розтопіть {{0|масло}}.")
    assert.strictEqual(linked("Всипте борошно, 30 г, і мішайте.", butter), "Всипте {{1|борошно}}, і мішайте.")
    assert.strictEqual(linked("Melt the butter (30 g).", [[3, 50]]), "Melt the {{0|butter}}.")
    assert.strictEqual(linked("Додайте вершкове масло — 20 г.", butter), "Додайте {{0|вершкове масло}}.")
  })

  it("stays when it is not unambiguous, and a reference beside it lets go", () => {
    for (const text of [
      // A portion, another thing's amount, a bare number, another unit.
      "Всипте борошно, 10 г за раз.",
      "Додайте ще масла (5 г).",
      "Мішайте борошно, 2 хвилини.",
      "Влийте масло (20 мл).",
      // Two mentions.
      "Додайте масло (5 г), а потім масло (15 г)."
    ]) {
      assert.strictEqual(linked(text, butter), text)
    }
    // The amount stands between two names, and is the second one's.
    assert.strictEqual(
      linked("Розтопіть масло, 30 г борошна всипте.", butter),
      "Розтопіть масло, {{1|борошна}} всипте."
    )
    assert.strictEqual(linked("Додайте ще {{0|масла}} (5 г).", butter), "Додайте ще масла (5 г).")
    assert.strictEqual(linked("Розтопіть {{0|масло}} (30 г).", butter, "equal"), "Розтопіть масло (30 г).")
  })
})

describe("words that only look alike", () => {
  it("are not taken for one another", () => {
    for (const [listed, written] of [
      ["сир", "сироп"],
      ["сироп", "сир"],
      ["сіль", "сік"],
      ["рис", "риба"],
      ["oil", "oat"],
      ["corn", "cord"],
      ["pea", "pear"]
    ] as const) {
      const content = recipe([`Add 20 g ${written}.`, [0, 20]])
      const named = {
        ...content,
        ingredients: content.ingredients.slice(0, 1).map((one) => ({ ...one, name: listed }))
      }
      assert.strictEqual(linkStepReferences(named, "settled").steps[0]?.text, `Add 20 g ${written}.`, listed)
    }
  })

  it("while the cases and plurals of one word are", () => {
    for (const [listed, written] of [
      ["сир", "сиру"],
      ["сир", "сиром"],
      ["мед", "меду"],
      ["egg", "eggs"],
      ["цибуля", "цибулю"]
    ] as const) {
      const content = recipe([`Add 20 g ${written}.`, [0, 20]])
      const named = {
        ...content,
        ingredients: content.ingredients.map((one, at) => (at === 0 ? { ...one, name: listed } : one))
      }
      assert.strictEqual(linkStepReferences(named, "settled").steps[0]?.text, `Add {{0|${written}}}.`, listed)
    }
  })
})

describe("stepSentence", () => {
  const content = recipe([
    "Перетріть {{0|творог}} з {{1|яйцями}} та {{2|цукром}}, потім ще раз {{0|творог}}.",
    [0, 20],
    [2, 2, "piece"],
    [1]
  ])

  it("shows each amount in brackets after its words, the first time only", () => {
    const [step] = content.steps
    assert.isDefined(step)
    assert.strictEqual(
      stepSentence(step, "uk"),
      "Перетріть творог (20 г) з яйцями (2 шт.) та цукром, потім ще раз творог."
    )
    assert.strictEqual(stepWords(step), "Перетріть творог з яйцями та цукром, потім ще раз творог.")
  })

  it("follows the servings", () => {
    const [step] = scaleRecipe(content, Servings.make(3)).steps
    assert.isDefined(step)
    assert.include(stepSentence(step, "uk"), "творог (30 г) з яйцями (3 шт.)")
  })

  it("writes units as the ingredient list does", () => {
    const [step] = recipe(["Add {{0|the milk}}.", [0, 1.5, "glass"]]).steps
    assert.isDefined(step)
    assert.strictEqual(stepSentence(step, "en"), "Add the milk (1.5 glasses).")
    assert.strictEqual(stepSentence(step, "uk"), "Add the milk (1,5 склянки).")
    const [eggs] = recipe(["Beat {{0|the egg}}.", [2, 1, "piece"]]).steps
    assert.isDefined(eggs)
    assert.strictEqual(stepSentence(eggs, "en"), "Beat the egg (1 pc).")
  })
})

describe("a translated step", () => {
  const content = recipe(["Розтопіть {{0|масла}}.", [0, 20], [1, 30]])
  const translate = (text: string): string =>
    applyRecipeText(content, { steps: [{ text }] }).pipe((translated) =>
      translated._tag === "Some" ? (translated.value.steps[0]?.text ?? "") : ""
    )

  it("keeps its source's references with its own words", () => {
    assert.strictEqual(translate("Melt {{0|butter}}."), "Melt {{0|butter}}.")
  })

  it("may drop a reference but not add one", () => {
    assert.strictEqual(translate("Melt the butter."), "Melt the butter.")
    assert.strictEqual(translate("Melt {{1|butter}} {{5|now}}."), "Melt butter now.")
  })
})

describe("usesFromMentions", () => {
  it("gives a step the uses its sentence names, with the whole amount of one named nowhere else", () => {
    const content = recipe(
      ["Розтопіть {{вершкове масло|масла}} і {{борошно|борошна}}."],
      ["Ще {{борошно|борошна}} та {{перець|перцю}}."]
    )
    const bare: RecipeContent = {
      ...content,
      steps: content.steps.map(({ text, timerSeconds }) => ({ text, timerSeconds }))
    }
    const linkedContent = linkStepReferences(usesFromMentions(bare), "equal")
    assert.deepStrictEqual(
      linkedContent.steps.map((step) => [
        step.text,
        step.uses?.map((use) => (use.amount === undefined ? null : Number(use.amount.quantity)))
      ]),
      [
        ["Розтопіть {{0|масла}} і {{1|борошна}}.", [20, null]],
        ["Ще {{0|борошна}} та перцю.", [null]]
      ]
    )
  })
})

describe("rewrittenStep", () => {
  const [before] = recipe(["Додайте масло, далі {{0|масло}} і {{1|борошно}}.", [0, 20], [1, 30]]).steps
  assert.isDefined(before)
  const swapped = (use: number) => Option.some(1 - use)

  it("keeps the references of a sentence left alone where they were", () => {
    assert.strictEqual(
      rewrittenStep(before, stepWords(before), swapped),
      "Додайте масло, далі {{1|масло}} і {{0|борошно}}."
    )
  })

  it("puts them back on their words in a changed one, and lets go of words that are gone", () => {
    assert.strictEqual(
      rewrittenStep(before, "Всипте борошно, тоді масло.", swapped),
      "Всипте борошно, тоді {{1|масло}}."
    )
    assert.strictEqual(rewrittenStep(before, "Маслоробка.", swapped), "Маслоробка.")
  })

  it("leaves the words of a use that is gone", () => {
    assert.strictEqual(
      rewrittenStep(before, stepWords(before), () => Option.none()),
      stepWords(before)
    )
  })
})

describe("an amount written inside a mention's words", () => {
  const flour: readonly Use[] = [[1, 100]]
  const one = (text: string, amounts: WrittenAmounts = "settled") => linked(text, flour, amounts)

  it("is taken out when it says what the use says, or can only mean it", () => {
    assert.strictEqual(one("Всипте в миску {{0|100 г борошна}}."), "Всипте в миску {{0|борошна}}.")
    assert.strictEqual(one("Всипте {{0|борошна (100 г)}}."), "Всипте {{0|борошна}}.")
    assert.strictEqual(one("Всипте {{0|борошна, 100 г}}.", "equal"), "Всипте {{0|борошна}}.")
    assert.strictEqual(one("Всипте {{0|борошно 100 г}}."), "Всипте {{0|борошно}}.")
    assert.strictEqual(one("Всипте {{0|120 г борошна}}."), "Всипте {{0|борошна}}.")
    assert.strictEqual(linked("Melt {{0|50 g of butter}}.", [[3, 50]]), "Melt {{0|butter}}.")
    assert.strictEqual(linked("Beat {{0|2 eggs}}.", [[2, 2, "piece"]]), "Beat {{0|eggs}}.")
  })

  it("stays as plain words when it contradicts the use", () => {
    assert.strictEqual(one("Всипте {{0|120 г борошна}}.", "equal"), "Всипте 120 г борошна.")
    assert.strictEqual(one("Всипте ще {{0|20 г борошна}}."), "Всипте ще 20 г борошна.")
  })

  it("is not read into a part, or a number that belongs to the name", () => {
    for (const words of ["half the flour", "решту борошна", "the remaining flour", "00 flour"]) {
      assert.strictEqual(one(`Add {{0|${words}}}.`), `Add {{0|${words}}}.`)
    }
  })
})

describe("addNamedUses", () => {
  const without = (...texts: readonly string[]): RecipeContent => {
    const content = recipe(...texts.map((text) => [text] as const))
    return { ...content, ingredients: content.ingredients.slice(0, 2) }
  }
  const repaired = (content: RecipeContent) =>
    linkStepReferences(addNamedUses(content), "settled").steps.map((step) => [
      step.text,
      (step.uses ?? []).map((use) => [use.ingredient, Number(use.amount?.quantity)])
    ])

  it("gives the step that names an unused ingredient its whole amount", () => {
    assert.deepStrictEqual(repaired(without("Всипте в миску {{борошно|100 г борошна}}.", "Мішайте.")), [
      ["Всипте в миску {{0|борошна}}.", [[1, 30]]],
      ["Мішайте.", []]
    ])
  })

  it("gives it to the first of several steps, and leaves the later ones the words", () => {
    assert.deepStrictEqual(repaired(without("Всипте {{борошно|борошно}}.", "Перемішайте {{борошно|борошно}}.")), [
      ["Всипте {{0|борошно}}.", [[1, 30]]],
      ["Перемішайте борошно.", []]
    ])
  })

  it("leaves unused what several steps split, or no sentence names", () => {
    for (const texts of [
      ["Всипте половину {{борошно|борошна}}.", "Додайте {{борошно|борошно}}."],
      ["Add {{борошно|flour}}.", "Add the rest of the {{борошно|flour}}."],
      ["Додайте {{борошно|борошна}}.", "Всипте {{борошно|решту борошна}}."],
      ["Мішайте.", "Подавайте."]
    ]) {
      const content = without(...texts)
      assert.strictEqual(addNamedUses(content), content)
    }
  })

  it("does not let a position nothing stood behind come to mean an added use", () => {
    assert.deepStrictEqual(repaired(without("Розтопіть {{0|масла}} і всипте {{борошно|борошно}}.")), [
      [
        "Розтопіть {{0|масла}} і всипте {{1|борошно}}.",
        [
          [0, 20],
          [1, 30]
        ]
      ]
    ])
  })
})
