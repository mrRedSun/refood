import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { callsTools, says, scriptedModel } from "./fakes.ts"
import { evaluateNames, requests } from "./support/namesEvaluation.ts"
import { omelette, suggest } from "./support/recipes.ts"

describe("the evaluation of dish names", () => {
  it.effect("prints each request with the names its dish is looked up by", () =>
    Effect.gen(function* () {
      const printed: string[] = []
      const given = { ...omelette(), dishName: { en: "cheese omelette", uk: "омлет", plainer: ["omelette"] } }
      const model = scriptedModel(callsTools(suggest(given)), says("Here."))

      yield* evaluateNames(model.layer, {
        concurrency: 1,
        patience: Duration.seconds(150),
        print: (line) => void printed.push(line)
      })

      assert.strictEqual(requests.length, 20)
      assert.strictEqual(printed.length, 20)
      assert.strictEqual(
        printed[0],
        "[en] Suggest one dinner with turkey mince.\n  Omelette\n    exact:   cheese omelette\n    plainer: omelette"
      )
      assert.include(printed[1], "no dish suggested")
    })
  )
})
