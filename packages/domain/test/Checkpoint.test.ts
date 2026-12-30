import { assert, describe, it } from "@effect/vitest"
import { Option, Result } from "effect"
import {
  type AggregateRef,
  AggregateVersion,
  type CheckpointEntry,
  closeCheckpoint,
  planUndo,
  undoCheckpoint
} from "../src/index.ts"

describe("checkpoint state", () => {
  it("closes only an open checkpoint", () => {
    assert.deepStrictEqual(closeCheckpoint("Open"), Result.succeed("Closed"))
    assert.isTrue(Result.isFailure(closeCheckpoint("Closed")))
  })

  it("undoes only a closed checkpoint, so a second undo is refused", () => {
    assert.deepStrictEqual(undoCheckpoint("Closed"), Result.succeed("Undone"))
    for (const state of ["Open", "Undone"] as const) {
      const result = undoCheckpoint(state)
      assert.isTrue(Result.isFailure(result))
      if (Result.isFailure(result)) {
        assert.strictEqual(result.failure._tag, "CheckpointNotUndoable")
        assert.strictEqual(result.failure.state, state)
      }
    }
  })
})

const recipe: AggregateRef = { kind: "Recipe", id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55" }
const note: AggregateRef = { kind: "KitchenNote", id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a56" }
const v = (n: number) => AggregateVersion.make(n)

const entries: readonly CheckpointEntry[] = [
  {
    ref: recipe,
    before: Option.some({ title: "Борщ" }),
    after: Option.some({ title: "Борщ зелений" }),
    versionAfter: v(4)
  },
  { ref: note, before: Option.none(), after: Option.some({ text: "No coriander" }), versionAfter: v(1) }
]

describe("planUndo", () => {
  it("restores the earlier content, last change first", () => {
    const plan = planUndo(entries, (ref) => (ref.kind === "Recipe" ? v(4) : v(1)))
    assert.deepStrictEqual(
      plan,
      Result.succeed([
        { ref: note, restore: Option.none(), basedOn: v(1) },
        { ref: recipe, restore: Option.some({ title: "Борщ" }), basedOn: v(4) }
      ])
    )
  })

  it("undoes nothing and names every aggregate changed since", () => {
    const plan = planUndo(entries, (ref) => (ref.kind === "Recipe" ? v(5) : v(1)))
    assert.isTrue(Result.isFailure(plan))
    if (Result.isFailure(plan)) {
      assert.deepStrictEqual(plan.failure.changedSince, [recipe])
    }
  })
})
