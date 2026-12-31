import { AggregateVersion, Household, KitchenNote, KitchenNoteId, MemberProfile, ToolCard } from "@refood/domain"
import { Effect, Schema } from "effect"
import { defineTool, encoded, trusted } from "../Tool.ts"

const Text = KitchenNote.fields.text

const NoteChange = Schema.TaggedUnion({
  Add: { text: Text },
  Edit: { id: KitchenNoteId, version: AggregateVersion, text: Text },
  Remove: { id: KitchenNoteId, version: AggregateVersion }
})

/** A new or changed note, with its card. */
const saved = (note: typeof KitchenNote.Type) =>
  Effect.map(encoded(KitchenNote, note), (data) =>
    trusted(data, ToolCard.cases.KitchenNote.make({ noteId: note.id, text: note.text }))
  )

export const householdTools = [
  defineTool({
    name: "get_household_context",
    description: "The Household, its Members' allergies, dislikes and energy targets, and the KitchenNotes.",
    input: Schema.Struct({}),
    scopes: ["household:read"],
    readOnly: true,
    run: (_input, { repositories }) =>
      Effect.gen(function* () {
        // MemberProfile has no body data: that stays in the Member's private record.
        const { household, members } = yield* repositories.household
        const notes = yield* repositories.notes.list
        return trusted({
          household: yield* encoded(Household, household),
          members: yield* encoded(Schema.Array(MemberProfile), members),
          kitchenNotes: yield* encoded(Schema.Array(KitchenNote), notes)
        })
      })
  }),
  defineTool({
    name: "update_kitchen_notes",
    description: "Adds, edits or removes one KitchenNote. Only when the Member asks for it in their own words.",
    input: Schema.Struct({ change: NoteChange }),
    scopes: ["kitchen-notes:write"],
    readOnly: false,
    risk: "memory",
    run: ({ change: note }, { repositories, change }) => {
      switch (note._tag) {
        case "Add":
          return change(repositories.notes.create(note.text)).pipe(
            Effect.flatMap(saved)
          )
        case "Edit":
          return change(repositories.notes.update(note.id, note.version, note.text)).pipe(
            Effect.flatMap(saved)
          )
        case "Remove":
          return change(repositories.notes.remove(note.id, note.version)).pipe(Effect.as(trusted({ removed: note.id })))
      }
    }
  })
]
