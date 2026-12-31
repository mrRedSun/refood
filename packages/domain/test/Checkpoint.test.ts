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

describe("planUndo with several changes to one aggregate", () => {
  const list: AggregateRef = { kind: "ShoppingList", id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a57" }

  it("compares with the last change and restores what the first change found, in one step", () => {
    const twoAdds: readonly CheckpointEntry[] = [
      { ref: list, before: Option.some({ items: [] }), after: Option.some({ items: ["milk"] }), versionAfter: v(2) },
      {
        ref: list,
        before: Option.some({ items: ["milk"] }),
        after: Option.some({ items: ["milk", "eggs"] }),
        versionAfter: v(3)
      }
    ]
    assert.deepStrictEqual(
      planUndo(twoAdds, () => v(3)),
      Result.succeed([{ ref: list, restore: Option.some({ items: [] }), basedOn: v(3) }])
    )
    assert.isTrue(Result.isFailure(planUndo(twoAdds, () => v(4))))
  })

  it("undoes a create-then-delete in one turn by deleting again", () => {
    const createThenDelete: readonly CheckpointEntry[] = [
      { ref: note, before: Option.none(), after: Option.some({ text: "x" }), versionAfter: v(0) },
      { ref: note, before: Option.some({ text: "x" }), after: Option.none(), versionAfter: v(1) }
    ]
    assert.deepStrictEqual(
      planUndo(createThenDelete, () => v(1)),
      Result.succeed([{ ref: note, restore: Option.none(), basedOn: v(1) }])
    )
  })

  it("orders steps by each aggregate's last change, latest first", () => {
    const mixed: readonly CheckpointEntry[] = [
      { ref: list, before: Option.some({ items: [] }), after: Option.some({ items: ["a"] }), versionAfter: v(1) },
      { ref: recipe, before: Option.some({ title: "A" }), after: Option.some({ title: "B" }), versionAfter: v(4) },
      {
        ref: list,
        before: Option.some({ items: ["a"] }),
        after: Option.some({ items: ["a", "b"] }),
        versionAfter: v(2)
      }
    ]
    const plan = planUndo(mixed, (ref) => (ref.kind === "Recipe" ? v(4) : v(2)))
    assert.deepStrictEqual(Result.isSuccess(plan) ? plan.success.map((step) => step.ref.kind) : [], [
      "ShoppingList",
      "Recipe"
    ])
  })
})
