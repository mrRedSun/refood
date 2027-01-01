import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { callsTools, says, scriptedModel } from "./fakes.ts"
import { cases, judge, report } from "./support/pantryEvaluation.ts"

const asked = (message: string) => {
  const found = cases.find((candidate) => candidate.message === message)
  assert.isDefined(found)
  return found
}

const patience = Duration.seconds(30)

describe("the Pantry evaluation", () => {
  it("holds at least 24 sentences, in both languages", () => {
    assert.isAtLeast(cases.length, 24)
    assert.isAtLeast(cases.filter((each) => each.locale === "uk").length, 10)
    assert.isAtLeast(cases.filter((each) => each.locale === "en").length, 10)
  })

  it.live("passes a sentence that left the Pantry as expected, told or asked in a chat", () =>
    Effect.gen(function* () {
      const half = callsTools([
        "update_pantry",
        { changes: [{ _tag: "Use", name: "milk", used: { quantity: 500, unit: "ml" }, place: null }] }
      ])
      const told = yield* judge(scriptedModel(half, says("")).layer, asked("used half the milk"), patience)
      assert.deepStrictEqual(told.problems, [])
      const chatted = yield* judge(
        scriptedModel(says("Boil it in twice its volume of water.")).layer,
        asked("How do I boil rice so it stays fluffy?"),
        patience
      )
      assert.deepStrictEqual(chatted.problems, [])
    })
  )

  it.live("says what is wrong and what was called when a sentence fails", () =>
    Effect.gen(function* () {
      const all = callsTools(["update_pantry", { changes: [{ _tag: "Use", name: "milk", used: "all", place: null }] }])
      const judged = yield* judge(scriptedModel(all, says("Done.")).layer, asked("used half the milk"), patience)
      const printed = report(judged)
      assert.include(printed, "FAIL [tell en] used half the milk")
      assert.include(printed, "missing /^milk$/iu 500 ml in fridge")
      assert.include(printed, 'called update_pantry {"changes"')
    })
  )
})
