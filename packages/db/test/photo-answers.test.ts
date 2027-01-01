import { assert, describe, layer } from "@effect/vitest"
import { PhotoSourceAnswers } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { PhotoSourceAnswersLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const day = 24 * 60 * 60 * 1000
const noon = Date.parse("2027-01-01T12:00:00Z")

/** The store as one process has it: built afresh, it is another process or the same one restarted. */
const process_ = <A>(use: (answers: PhotoSourceAnswers["Service"]) => Effect.Effect<A>) =>
  Effect.flatMap(PhotoSourceAnswers, use).pipe(Effect.provide(Layer.fresh(PhotoSourceAnswersLive)))

describe.skipIf(!hasTestDatabase)("kept photo answers", () => {
  layer(TestDatabase)((it) => {
    it.effect("are read by every process until they expire, and forgotten by a later one", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const kept = sql<{ request: string }>`SELECT request FROM photo_source_answers ORDER BY request`.pipe(
          Effect.map((rows) => rows.map((row) => row.request))
        )
        yield* process_((answers) => answers.keep("one", "[1]", noon + day, noon))
        assert.deepStrictEqual(yield* process_((answers) => answers.read("one", noon + day - 1)), Option.some("[1]"))
        assert.deepStrictEqual(yield* process_((answers) => answers.read("one", noon + day)), Option.none())
        assert.deepStrictEqual(yield* process_((answers) => answers.read("other", noon)), Option.none())

        // Asked again, the request takes the new answer.
        yield* process_((answers) => answers.keep("one", "[2]", noon + day, noon))
        assert.deepStrictEqual(yield* process_((answers) => answers.read("one", noon)), Option.some("[2]"))

        yield* process_((answers) => answers.keep("two", "[]", noon + 2 * day, noon + day))
        assert.deepStrictEqual(yield* kept, ["two"])
      })
    )
  })
})
