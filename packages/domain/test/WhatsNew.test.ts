import { describe, expect, it } from "@effect/vitest"
import { atMost, ReleaseNoteId, whatsNewFor, type Since } from "../src/WhatsNew.ts"

const note = (id: string, date: string) => ({ id: ReleaseNoteId.make(id), date })

// Newest first, as the list is kept. Three days.
const notes = [
  note("g", "2027-01-03"),
  note("f", "2027-01-03"),
  note("e", "2027-01-02"),
  note("d", "2027-01-02"),
  note("c", "2027-01-02"),
  note("b", "2027-01-01"),
  note("a", "2027-01-01")
]

const seen = (id: string): Since => ({ _tag: "Seen", id: ReleaseNoteId.make(id) })

const ids = (since: Since): unknown => {
  const plan = whatsNewFor(notes, since)
  return plan._tag === "Tell" ? [plan.notes.map((entry) => entry.id), plan.more, plan.newest] : plan
}

describe("what there is to tell a Member", () => {
  it("is nothing when they have seen the newest entry", () => {
    expect(ids(seen("g"))).toEqual({ _tag: "Nothing" })
  })

  it("is the entries above the last one seen", () => {
    expect(ids(seen("f"))).toEqual([["g"], false, "g"])
  })

  it(`is at most ${String(atMost)}, saying there are more`, () => {
    expect(ids(seen("c"))).toEqual([["g", "f", "e", "d"], false, "g"])
    expect(ids(seen("b"))).toEqual([["g", "f", "e", "d", "c"], false, "g"])
    expect(ids(seen("a"))).toEqual([["g", "f", "e", "d", "c"], true, "g"])
  })

  it("is nothing for a new Member, whose mark starts at the newest entry", () => {
    expect(ids({ _tag: "NewMember" })).toEqual({ _tag: "MarkSilently", id: "g" })
  })

  it("is the newest day's changes for a Member from before there was a mark", () => {
    expect(ids({ _tag: "EarlierMember" })).toEqual([["g", "f"], false, "g"])
  })

  it("is nothing for an id no longer in the list, and moves the mark to one that is", () => {
    expect(ids(seen("rolled-back"))).toEqual({ _tag: "MarkSilently", id: "g" })
  })

  it("is nothing for an empty list", () => {
    expect(whatsNewFor([], { _tag: "EarlierMember" })).toEqual({ _tag: "Nothing" })
  })
})
