import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Stream } from "effect"
import { callsTools, says, type Script, scriptedModel } from "./fakes.ts"
import { cases, judge } from "./support/pantryEvaluation.ts"

const halfTheMilk = (() => {
  const found = cases.find((candidate) => candidate.message === "used half the milk")
  if (found === undefined) throw new Error("The evaluation has no such sentence")
  return found
})()

const use = { _tag: "Use", name: "milk", place: null, used: { quantity: 500, unit: "ml" } }
const right = callsTools(["update_pantry", { changes: [use] }])
const wrong = callsTools(["update_pantry", { changes: [{ ...use, "used ": null }] }])

const told = (...scripts: readonly Script[]) =>
  judge(scriptedModel(...scripts).layer, halfTheMilk, Duration.seconds(30))

describe("telling the Pantry", () => {
  it.live("does not count a change twice when the model sends it again", () =>
    Effect.gen(function* () {
      const judged = yield* told(right, right, says(""))
      assert.deepStrictEqual(judged.problems, [])
      assert.strictEqual(judged.calls.length, 1)
    })
  )

  it.live("records on a second try after a refused call", () =>
    Effect.gen(function* () {
      const judged = yield* told(wrong, right, says(""))
      assert.deepStrictEqual(judged.problems, [])
      assert.strictEqual(judged.refused, 1)
    })
  )

  it.live("says it did not work when every step was refused", () =>
    Effect.gen(function* () {
      const judged = yield* told(wrong)
      assert.strictEqual(judged.answer, "That did not work, and nothing was changed. Try again.")
    })
  )

  it.live("says it did not work when a refused call ends in no words", () =>
    Effect.gen(function* () {
      const judged = yield* told(wrong, says(""), Stream.empty)
      assert.strictEqual(judged.answer, "That did not work, and nothing was changed. Try again.")
    })
  )

  it.live("does not count a change twice in a chat turn either", () =>
    Effect.gen(function* () {
      const model = scriptedModel(right, right, says("Noted."))
      const judged = yield* judge(model.layer, { ...halfTheMilk, via: "chat" }, Duration.seconds(30))
      assert.deepStrictEqual(judged.problems, [])
      assert.strictEqual(judged.calls.length, 1)
    })
  )
})
