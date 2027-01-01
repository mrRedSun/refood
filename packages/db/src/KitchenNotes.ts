import { AggregateVersion, KitchenNote, KitchenNoteId, type RevisionConflict } from "@refood/domain"
import { Context, type DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { type ChangeContext, HouseholdScope } from "./Scope.ts"

/** A note with when it was first written. */
export interface DatedKitchenNote extends KitchenNote {
  readonly addedAt: DateTime.Utc
}

const DatedRow = Schema.Struct({ ...KitchenNote.fields, addedAt: Schema.DateTimeUtcFromDate })

/** What a KitchenNote's checkpoint entries store: its text. */
const NoteState = Schema.Struct({ text: KitchenNote.fields.text })
type NoteState = typeof NoteState.Type

const noteSql: AggregateSql<NoteState, SqlClient.SqlClient | HouseholdScope> = {
  kind: "KitchenNote",
  state: NoteState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM kitchen_notes
      WHERE id = ${id} AND household_id = ${scope.householdId}
      FOR UPDATE
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
      version: AggregateVersion.make(row.version),
      deleted: row.deleted
    }))
  }),
  read: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ text: string | null }>`
      SELECT text FROM kitchen_notes WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    // A purged note keeps its row but no text, so there is nothing to restore.
    return Option.flatMap(Option.fromNullishOr(rows[0]), (row) =>
      Option.map(Option.fromNullishOr(row.text), (text) => ({ text }))
    )
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    yield* sql`
      UPDATE kitchen_notes SET text = ${state.text}, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a KitchenNote. */
export const restoreKitchenNote = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(noteSql, id, before, basedOn)

/**
 * The Household's KitchenNotes. Writes are versioned and recorded in the open checkpoint, and a
 * delete leaves a tombstone so undo can restore it. Which turns may call the writes is decided
 * above this layer (docs/ARCHITECTURE.md, "Untrusted content in turns").
 */
export class KitchenNoteRepository extends Context.Service<
  KitchenNoteRepository,
  {
    /** The live notes, oldest first. */
    readonly list: Effect.Effect<readonly KitchenNote[]>
    /** The live notes, oldest first, each with when it was first written, for the Members' list. */
    readonly dated: Effect.Effect<readonly DatedKitchenNote[]>
    readonly create: (text: string) => Effect.Effect<KitchenNote, never, ChangeContext>
    readonly update: (
      id: KitchenNoteId,
      expected: AggregateVersion,
      text: string
    ) => Effect.Effect<KitchenNote, NotFound | RevisionConflict, ChangeContext>
    readonly remove: (
      id: KitchenNoteId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
  }
>()("@refood/db/KitchenNoteRepository") {}

/** One Household's notes, bound to the `HouseholdScope` it is built in. */
export const makeKitchenNoteRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const toNotes = Schema.decodeUnknownEffect(Schema.Array(KitchenNote))

  const select = (id: Option.Option<KitchenNoteId>) =>
    Effect.flatMap(
      sql`
        SELECT id, household_id AS "householdId", text, author_id AS "authorId", version FROM kitchen_notes
        WHERE household_id = ${scope.householdId} AND deleted_at IS NULL
          ${Option.match(id, { onNone: () => sql``, onSome: (value) => sql`AND id = ${value}` })}
        ORDER BY created_at, id
      `,
      toNotes
    )

  const one = (id: KitchenNoteId) =>
    select(Option.some(id)).pipe(
      Effect.flatMap((notes) =>
        Effect.fromOption(Option.fromNullishOr(notes[0]), () => new NotFound({ kind: "KitchenNote" }))
      )
    )

  const list = run(select(Option.none())).pipe(Effect.withSpan("KitchenNoteRepository.list"))

  const dated = run(
    Effect.flatMap(
      sql`
        SELECT id, household_id AS "householdId", text, author_id AS "authorId", version, created_at AS "addedAt"
        FROM kitchen_notes
        WHERE household_id = ${scope.householdId} AND deleted_at IS NULL
        ORDER BY created_at, id
      `,
      Schema.decodeUnknownEffect(Schema.Array(DatedRow))
    )
  ).pipe(Effect.withSpan("KitchenNoteRepository.dated"))

  const create = Effect.fn("KitchenNoteRepository.create")((text: string) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const state = yield* Schema.decodeUnknownEffect(NoteState)({ text })
          const rows = yield* sql<{ id: string }>`
            INSERT INTO kitchen_notes (id, household_id, author_id, text, version)
            VALUES (gen_random_uuid(), ${scope.householdId}, ${scope.memberId}, ${state.text}, 0)
            RETURNING id
          `
          const id = KitchenNoteId.make(rows[0]?.id ?? "")
          yield* recordCreate(noteSql, id, state)
          return yield* Effect.orDie(one(id))
        })
      )
    )
  )

  const update = Effect.fn("KitchenNoteRepository.update")(
    (id: KitchenNoteId, expected: AggregateVersion, text: string) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const state = yield* Schema.decodeUnknownEffect(NoteState)({ text })
            yield* updateState(noteSql, id, expected, state)
            return yield* Effect.orDie(one(id))
          })
        )
      )
  )

  const remove = Effect.fn("KitchenNoteRepository.remove")((id: KitchenNoteId, expected: AggregateVersion) =>
    run(sql.withTransaction(removeRow(noteSql, id, expected)))
  )

  return KitchenNoteRepository.of({ list, dated, create, update, remove })
})

export const KitchenNoteRepositoryLive = Layer.effect(KitchenNoteRepository, makeKitchenNoteRepository)
