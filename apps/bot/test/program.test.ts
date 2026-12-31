import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { program } from "../src/program.ts"

describe("@refood/bot", () => {
  it.effect("runs its program", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* program, "started")
    })
  )
})
