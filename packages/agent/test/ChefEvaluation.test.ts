import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Option, Stream } from "effect"
import { TestClock } from "effect/testing"
import { callsTools, says, scriptedModel } from "./fakes.ts"
import { evaluate, measure, questions, report } from "./support/chefEvaluation.ts"
import { omelette, suggest } from "./support/recipes.ts"

const egg = { locale: "uk", message: "Запропонуй одну страву з яєць." } as const

describe("the chef's evaluation", () => {
  it.effect("measures a turn: calls, attempts, refused rules and dishes", () =>
    Effect.gen(function* () {
      const unused = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const model = scriptedModel(says(""), callsTools(suggest(unused)), callsTools(suggest(omelette())), says("Ось."))

      const measured = yield* measure(model.layer, egg, Duration.seconds(150))

      assert.strictEqual(measured.outcome, "done")
      assert.strictEqual(measured.modelCalls, 4)
      assert.deepStrictEqual(measured.askedAgain, ["step 1 said nothing"])
      assert.deepStrictEqual(measured.refused, { "unused-ingredient": 1 })
      assert.deepStrictEqual(measured.dishes, ["Omelette"])
      assert.isTrue(Option.isSome(measured.firstCard))
      assert.include(report(measured), "refused checks: unused-ingredient ×1")
      assert.include(report(measured), "steps per dish: 1; dishes without tips: 1")
    })
  )

  it.effect("prints why a turn failed", () =>
    Effect.gen(function* () {
      const measured = yield* measure(scriptedModel(says("")).layer, egg, Duration.seconds(150))

      assert.include(report(measured), "failed: replyIncomplete (step 1, second attempt said nothing); first text")
    })
  )

  it.effect("gives up on a question that takes too long", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(measure(scriptedModel(Stream.never).layer, egg, Duration.seconds(20)))
      yield* TestClock.adjust("20 seconds")

      assert.strictEqual((yield* Fiber.join(fiber)).outcome, "gave up after 20 s")
    })
  )

  it.effect("reports every question", () =>
    Effect.gen(function* () {
      const printed: string[] = []

      yield* evaluate(scriptedModel(says("Hello.")).layer, {
        concurrency: 3,
        patience: Duration.seconds(150),
        print: (line) => void printed.push(line)
      })

      assert.strictEqual(printed.length, questions.length)
    })
  )
})
