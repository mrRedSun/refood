import { Schema } from "effect"

/**
 * The stable name of one entry in the list of what changed, which ships with the web app. It is
 * stored as a Member's seen mark, so an entry keeps its id for good.
 */
export const ReleaseNoteId = Schema.String.check(
  Schema.isMaxLength(80),
  Schema.isPattern(/^[a-z0-9]+(-[a-z0-9]+)*$/u)
).pipe(Schema.brand("ReleaseNoteId"))
export type ReleaseNoteId = typeof ReleaseNoteId.Type

/** How far a Member has read the list. */
export const Since = Schema.TaggedUnion({
  /** Joined since refood keeps the mark, and has not opened the app to have it set. */
  NewMember: {},
  /** Was here before refood kept the mark. */
  EarlierMember: {},
  Seen: { id: ReleaseNoteId }
})
export type Since = typeof Since.Type

/** How many entries one telling holds. The rest are on the page. */
export const atMost = 5

export interface DatedNote {
  readonly id: ReleaseNoteId
  readonly date: string
}

export type WhatsNewPlan<Note extends DatedNote> =
  | { readonly _tag: "Nothing" }
  /** Nothing to tell, but the mark has to move: from here on, later entries are news. */
  | { readonly _tag: "MarkSilently"; readonly id: ReleaseNoteId }
  | {
      readonly _tag: "Tell"
      readonly notes: readonly Note[]
      readonly more: boolean
      readonly newest: ReleaseNoteId
    }

/**
 * What to tell a Member, from the list (newest first) and how far they have read. Order decides what
 * is new, not dates. A mark the list does not hold, as after a rollback, tells nothing.
 */
export const whatsNewFor = <Note extends DatedNote>(notes: readonly Note[], since: Since): WhatsNewPlan<Note> => {
  const newest = notes[0]
  if (newest === undefined) return { _tag: "Nothing" }
  const silently = { _tag: "MarkSilently", id: newest.id } as const
  const tell = (unread: readonly Note[]): WhatsNewPlan<Note> =>
    unread.length === 0
      ? { _tag: "Nothing" }
      : { _tag: "Tell", notes: unread.slice(0, atMost), more: unread.length > atMost, newest: newest.id }

  switch (since._tag) {
    case "NewMember":
      return silently
    case "EarlierMember":
      return tell(notes.filter((note) => note.date === newest.date))
    case "Seen": {
      const seen = notes.findIndex((note) => note.id === since.id)
      return seen === -1 ? silently : tell(notes.slice(0, seen))
    }
  }
}
