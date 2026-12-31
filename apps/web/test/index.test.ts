import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { uiPackage } from "../src/index.ts"

describe("@refood/web", () => {
  it.effect("reaches the ui package", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.succeed(uiPackage), "@refood/ui")
    })
  )
})
