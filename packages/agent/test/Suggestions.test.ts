import { assert, describe, it } from "@effect/vitest"
import { MediaId, type RecipeImage, type ToolCard } from "@refood/domain"
import { Effect, Option, Stream } from "effect"
import type { Response } from "effect/ai"
import { readSuggestion } from "../src/index.ts"
import { callsTools, checkpointIds, fakeKitchen, finish, outcomes, says, scriptedModel, tags, world } from "./fakes.ts"

const omelette = (title = "Omelette") => ({
  title,
  locale: "en",
  servings: 1,
  description: "A soft omelette.",
  prepMinutes: 3,
  cookMinutes: 4,
  totalMinutes: 7,
  equipment: ["frying pan, 20 cm"],
  storage: "Eat at once.",
  ingredients: [
    { name: "eggs", quantity: 2, unit: "piece" },
    { name: "salt", quantity: 2, unit: "g" }
  ],
  steps: [
    {
      title: "Cook",
      text: "Beat the eggs with the salt and fry.",
      minutes: 4,
      heat: { _tag: "Hob", level: "medium" },
      doneWhen: "The top is just set.",
      uses: [
        { ingredient: "Eggs", quantity: 2 },
        { ingredient: "salt", quantity: 2 }
      ]
    }
  ]
})

const suggest = (recipe: unknown) => ["suggest_recipe", recipe] as const

const photo: RecipeImage = {
  mediaId: MediaId.make("00000000-0000-4000-8000-000000000009"),
  source: "wikimediaCommons",
  license: "CC0",
  sourceUrl: Option.some("https://commons.wikimedia.org/wiki/File:Omelette.jpg"),
  author: Option.none()
}

const cardsIn = <E extends { readonly _tag: string }>(events: readonly E[]) =>
  events.flatMap((event) =>
    event._tag === "Card" ? [event as E & { readonly id: string; readonly card: ToolCard }] : []
  )

describe("reading a suggestion", () => {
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
      steps: recipe.steps.map((step) => ({ ...step, uses: [step.uses[0], { ingredient: "butter", quantity: 5 }] }))
    })
    assert.strictEqual(wrong._tag, "Failure")
    if (wrong._tag === "Failure") {
      assert.include(wrong.failure.join(" "), 'uses "butter", which is not listed')
      assert.include(wrong.failure.join(" "), '"salt" is listed, but no step uses it')
    }
  })
})

describe("suggesting in a turn", () => {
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

      assert.deepStrictEqual(tags(events).slice(0, 2), ["Card", "TextDelta"])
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

  it.effect("refuses to save an incomplete Recipe, and runs nothing", () =>
    Effect.gen(function* () {
      const bare = { content: { title: "Soup", locale: "en", servings: 2, ingredients: [], steps: [] } }
      const model = scriptedModel(callsTools(["create_recipe", bare]), says("Ok."))
      const kitchen = fakeKitchen()
      const { run } = world({ model, kitchen })

      const events = yield* run("Save a soup")

      assert.deepStrictEqual(outcomes(events), ["create_recipe:failed"])
      assert.deepStrictEqual(kitchen.executed, [])
      assert.include(model.asked[1]?.prompt, "Not saved")
    })
  )
})
