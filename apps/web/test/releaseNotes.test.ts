import { ReleaseNoteId } from "@refood/domain"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { releaseNotes } from "../src/features/whatsNew/notes.ts"

const longest = 140
const day = /^\d{4}-\d{2}-\d{2}$/u

describe("the list of what changed", () => {
  it("has ids that are ids, each used once", () => {
    const ids = releaseNotes.map((note) => note.id)
    for (const id of ids) expect(Schema.is(ReleaseNoteId)(id), id).toBe(true)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("says each change in both languages, in one short sentence", () => {
    for (const { id, text } of releaseNotes) {
      for (const sentence of [text.en, text.uk]) {
        expect(sentence.trim(), id).toBe(sentence)
        expect(sentence, id).toMatch(/[.!?]$/u)
        expect(sentence.length, `${id}: ${sentence}`).toBeLessThanOrEqual(longest)
      }
      expect(text.uk, id).toMatch(/\p{Script=Cyrillic}/u)
      expect(text.en, id).not.toMatch(/\p{Script=Cyrillic}/u)
    }
  })

  it("has real days, which never rise downwards", () => {
    const dates = releaseNotes.map((note) => note.date)
    for (const date of dates) {
      expect(date).toMatch(day)
      expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10)).toBe(date)
    }
    expect(dates).toEqual(dates.toSorted().toReversed())
  })
})
