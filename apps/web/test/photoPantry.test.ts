import { decidePhotoApply, type PantryItem, PantryPhotoProposal } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  draftOfProposal,
  type PhotoDraft,
  type PhotoEdit,
  photoReducer,
  photoView
} from "../src/features/chat/model/photoPantry.ts"
import { pantryItem } from "./pantryFixtures.ts"

const proposal = Schema.decodeUnknownSync(PantryPhotoProposal)({
  shows: "home",
  places: ["fridge"],
  foods: [
    { name: "Milk", amount: { quantity: 1000, unit: "ml" }, place: "fridge", sure: true },
    { name: "Flour", amount: { quantity: 1500, unit: "g" }, place: "fridge", sure: true },
    { name: "Yoghurt", amount: null, place: "fridge", sure: false },
    { name: "Butter", amount: { quantity: 200, unit: "g" }, place: "fridge", sure: true }
  ]
})

const items: readonly PantryItem[] = [
  pantryItem(1, "Milk", "fridge", { quantity: 500, unit: "ml" }),
  pantryItem(2, "Butter", "fridge", { quantity: 200, unit: "g" }),
  pantryItem(3, "Cream", "fridge", { quantity: 200, unit: "ml" }),
  pantryItem(4, "Rice", "pantry", "onHand")
]

const after = (...edits: readonly PhotoEdit[]): PhotoDraft =>
  edits.reduce(photoReducer, draftOfProposal("uk", proposal))

const viewOf = (draft: PhotoDraft) => photoView(draft, proposal, items)

/** What the server would do with the card's request, on the same Pantry. */
const decided = (draft: PhotoDraft) =>
  Option.map(viewOf(draft).request, (request) => decidePhotoApply(items, proposal.places, request))

describe("what a photo's card starts with", () => {
  it("ticks what the chef was sure of, and writes amounts the locale's way", () => {
    const draft = after()
    expect(draft.meaning).toBe("replace")
    expect(draft.lines.map((line) => line.ticked)).toEqual([true, true, false, true])
    expect(draft.lines.map((line) => [line.quantity, line.unit])).toEqual([
      ["1", "l"],
      ["1,5", "kg"],
      ["", "piece"],
      ["200", "g"]
    ])
  })

  it("sorts the foods against the Pantry, and lists what the fridge photo does not show", () => {
    const view = viewOf(after())
    expect(view.changed.map((row) => row.draft.name)).toEqual(["Milk"])
    expect(view.fresh.map((row) => row.draft.name)).toEqual(["Flour", "Yoghurt"])
    expect(view.same.map((row) => row.draft.name)).toEqual(["Butter"])
    expect(view.notSeen.map((item) => item.name)).toEqual(["Cream"])
    // The milk and the flour: the food the chef was not sure of waits for a tick.
    expect(view.count).toBe(2)
  })
})

describe("what the card sends", () => {
  it.each([
    ["as it starts", []],
    ["with the unsure food ticked", [{ _tag: "Ticked", line: 2, ticked: true }]],
    ["with an item marked gone", [{ _tag: "Gone", itemId: pantryItem(3, "Cream", "fridge", "onHand").id, gone: true }]],
    ["as bought food", [{ _tag: "Meant", meaning: "add" }]],
    [
      "with a food renamed and moved",
      [{ _tag: "Corrected", line: 1, correction: { name: "Rye flour", place: "pantry" } }]
    ]
  ] satisfies readonly (readonly [string, readonly PhotoEdit[]])[])("is what the server would write %s", (_, edits) => {
    const draft = after(...edits)
    const request = Option.getOrThrow(viewOf(draft).request)
    expect(Option.getOrThrow(decided(draft))).toEqual({ _tag: "Write", changes: request.expected })
  })

  it("ticks a line the Member corrects", () => {
    const draft = after({ _tag: "Corrected", line: 2, correction: { quantity: "2" } })
    expect(draft.lines[2]?.ticked).toBe(true)
    expect(viewOf(draft).count).toBe(3)
  })

  it("keeps a line where it was opened until its fields are closed", () => {
    const opened = after(
      { _tag: "Opened", editing: Option.some({ line: 1, group: "New" }) },
      { _tag: "Corrected", line: 1, correction: { name: "Cream" } }
    )
    expect(viewOf(opened).fresh.map((row) => row.index)).toEqual([1, 2])
    const closed = photoReducer(opened, { _tag: "Opened", editing: Option.none() })
    expect(viewOf(closed).fresh.map((row) => row.index)).toEqual([2])
  })

  it("does not wait for a line that is not ticked to be readable", () => {
    const view = viewOf(
      after({ _tag: "Corrected", line: 1, correction: { quantity: "x" } }, { _tag: "Ticked", line: 1, ticked: false })
    )
    expect(Option.isSome(view.request)).toBe(true)
  })

  it("keeps an item marked gone only while it is not seen", () => {
    const cream = pantryItem(3, "Cream", "fridge", "onHand").id
    const marked = after({ _tag: "Gone", itemId: cream, gone: true })
    expect(viewOf(marked).count).toBe(3)
    const bought = photoReducer(marked, { _tag: "Meant", meaning: "add" })
    expect(Option.getOrThrow(viewOf(bought).request).gone).toEqual([])
    expect(viewOf(photoReducer(marked, { _tag: "Gone", itemId: cream, gone: false })).count).toBe(2)
  })

  it.each([
    ["amount", { quantity: "a few" }],
    ["amount", { quantity: "0" }],
    ["name", { name: "  " }]
  ] as const)("sends nothing while a line has no readable %s", (problem, correction) => {
    const view = viewOf(after({ _tag: "Corrected", line: 0, correction }))
    expect(view.request).toEqual(Option.none())
    const rows = [...view.changed, ...view.fresh, ...view.same]
    expect(rows.flatMap((row) => Option.toArray(row.problem))).toEqual([problem])
  })

  it("sends nothing when nothing ticked would change the Pantry", () => {
    const view = viewOf(after({ _tag: "Ticked", line: 0, ticked: false }, { _tag: "Ticked", line: 1, ticked: false }))
    expect(view.count).toBe(0)
    expect(view.request).toEqual(Option.none())
  })
})
