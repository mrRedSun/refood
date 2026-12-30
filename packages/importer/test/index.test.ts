import { assert, describe, it } from "@effect/vitest"
import { Effect } from "effect"
import { packageName } from "../src/index.ts"

describe("@refood/importer", () => {
  it.effect("resolves through the workspace", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* Effect.succeed(packageName), "@refood/importer")
    })
  )
})
