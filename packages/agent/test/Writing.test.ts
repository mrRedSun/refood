import { assert, it } from "@effect/vitest"
import type { AgentEvent } from "@refood/domain"
import { Effect, Option, Stream } from "effect"
import type { Response } from "effect/ai"
import { writtenString, writtenTitle } from "../src/Placeholders.ts"
import { readSuggestion } from "../src/Suggestion.ts"
import { callsTools, finish, says, scriptedModel, world, describeEngines } from "./fakes.ts"
import { omelette, suggest } from "./support/recipes.ts"

type Part = Response.StreamPartEncoded

/** A model that writes each call's arguments a few characters at a time, then calls. */
const writes = (...calls: readonly (readonly [id: string, params: unknown])[]) =>
  Stream.fromIterable<Part>([
    ...calls.flatMap(([id, params]): readonly Part[] => {
      const written = JSON.stringify(params)
      return [
        { type: "tool-params-start", id, name: "suggest_recipe" },
        ...Array.from({ length: Math.ceil(written.length / 3) }, (_, index): Part => ({
          type: "tool-params-delta",
          id,
          delta: written.slice(index * 3, index * 3 + 3)
        })),
        { type: "tool-params-end", id },
        { type: "tool-call", id, name: "suggest_recipe", params }
      ]
    }),
    finish("tool-calls", 10)
  ])

/** What a client hears of the Recipes being written, in order. */
const places = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => {
    if (event._tag === "Writing") return [`writing ${event.title} ${event.id}`]
    return event._tag === "Card" && event.card._tag === "Suggestion"
      ? [`card ${event.card.content.title} ${event.id}`]
      : []
  })

const idOf = (place: string | undefined) => place?.split(" ").at(-1)

const unused = {
  ...omelette(),
  ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
}

describeEngines("the title of a Recipe being written", () => {
  it("is read once its string is closed, however far the rest has got", () => {
    const written = `{"dishName":{"title":"no"},"tips":["title",{"title":"no"}],"title":"A \\"soft\\" омлет"`
    for (let length = 0; length < written.length; length += 1) {
      assert.deepStrictEqual(writtenString(written.slice(0, length), ["title"]), Option.none())
    }
    assert.deepStrictEqual(writtenString(written, ["title"]), Option.some('A "soft" омлет'))
  })

  it("is found where a tool's arguments hold it", () => {
    const saved = `{"steps":[{"title":"Boil"}],"title":"Borshch",`
    assert.deepStrictEqual(writtenTitle("suggest_recipe", saved), Option.some("Borshch"))
    assert.deepStrictEqual(writtenTitle("update_recipe", saved), Option.none())
    assert.deepStrictEqual(writtenTitle("suggest_recipe", `{"title":""`), Option.none())
  })
})

describeEngines("a Recipe being written", () => {
  it.effect("is announced by its title before its card, which takes the same id", () =>
    Effect.gen(function* () {
      const model = scriptedModel(writes(["c1", omelette()], ["c2", omelette("Frittata")]), says("Here."))
      const { run, threads } = world({ model })

      const events = places(yield* run("Supper?"))

      assert.deepStrictEqual(events, [
        `writing Omelette ${idOf(events[0]) ?? ""}`,
        `card Omelette ${idOf(events[0]) ?? ""}`,
        `writing Frittata ${idOf(events[2]) ?? ""}`,
        `card Frittata ${idOf(events[2]) ?? ""}`
      ])
      assert.notStrictEqual(idOf(events[0]), idOf(events[2]))
      assert.strictEqual(threads.messages.at(-1)?.cards.length, 2)
    })
  )

  it.effect("keeps its place when it is refused and written again", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        writes(["c1", unused], ["c2", omelette("Frittata")]),
        writes(["c3", omelette("Better omelette")]),
        says("Here.")
      )
      const { run } = world({ model })

      const events = places(yield* run("Supper?"))

      const refused = idOf(events[0])
      assert.deepStrictEqual(events.slice(3), [
        `writing Better omelette ${refused ?? ""}`,
        `card Better omelette ${refused ?? ""}`
      ])
      // The other dish of the same answer had a place of its own.
      assert.notStrictEqual(idOf(events[1]), refused)
    })
  )

  it.effect("is taken over by a call whose arguments did not stream", () =>
    Effect.gen(function* () {
      const model = scriptedModel(writes(["c1", unused]), callsTools(suggest(omelette())), says("Here."))
      const { run } = world({ model })

      const events = places(yield* run("Supper?"))

      assert.deepStrictEqual(events, [
        `writing Omelette ${idOf(events[0]) ?? ""}`,
        `card Omelette ${idOf(events[0]) ?? ""}`
      ])
    })
  )
})

describeEngines("whether a step is hands-on", () => {
  const stepsOf = (handsOn: unknown) => {
    const recipe = omelette()
    const read = readSuggestion({ ...recipe, steps: recipe.steps.map((step) => ({ ...step, handsOn })) })
    assert.isTrue(read._tag === "Success")
    return read._tag === "Success" ? read.success.steps : []
  }

  it("is kept when the chef says, and never refuses a Recipe", () => {
    assert.strictEqual(stepsOf(true)[0]?.handsOn, true)
    assert.strictEqual(stepsOf(false)[0]?.handsOn, false)
    for (const odd of [undefined, null, "yes", 1]) {
      assert.notProperty(stepsOf(odd)[0], "handsOn")
    }
  })
})
