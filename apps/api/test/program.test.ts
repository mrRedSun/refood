import { assert, describe, it } from "@effect/vitest"
import { packageName as agent } from "@refood/agent"
import { packageName as db } from "@refood/db"
import { Locale } from "@refood/domain"
import { packageName as importer } from "@refood/importer"
import { packageName as mcpServer } from "@refood/mcp-server"
import { packageName as silpo } from "@refood/silpo"
import { Effect, Schema } from "effect"
import { program } from "../src/program.ts"

describe("@refood/api", () => {
  it.effect("runs its program", () =>
    Effect.gen(function* () {
      assert.strictEqual(yield* program, "started")
    })
  )

  it.effect("reaches every package it may import", () =>
    Effect.gen(function* () {
      assert.deepStrictEqual(
        [agent, db, importer, mcpServer, silpo],
        ["@refood/agent", "@refood/db", "@refood/importer", "@refood/mcp-server", "@refood/silpo"]
      )
      assert.strictEqual(yield* Schema.decodeUnknownEffect(Locale)("uk"), "uk")
    })
  )
})
