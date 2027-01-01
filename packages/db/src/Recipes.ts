import {
  AggregateVersion,
  MemberId,
  mixedOrigin,
  nextVersion,
  RecipeContent,
  RecipeId,
  RecipeImage,
  RecipeOrigin,
  RecipeRevisionId,
  RevisionConflict
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { recordChange } from "./Entries.ts"
import { NotFound } from "./Errors.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

/** A Recipe as a repository returns it: the aggregate with the content of its current revision. */
export interface StoredRecipe {
  readonly id: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly revisionNumber: number
  readonly version: AggregateVersion
  readonly content: RecipeContent
  readonly image: Option.Option<RecipeImage>
  readonly authorId: MemberId
  readonly revisedAt: DateTime.Utc
  /** Where the current revision's words came from. A revision from before origins were kept is `outside`. */
  readonly origin: RecipeOrigin
}

/** A revision written before origins were kept has none, and counts as outside. */
const StoredOrigin = Schema.NullOr(RecipeOrigin)
const originOf = (stored: RecipeOrigin | null): RecipeOrigin => stored ?? "outside"

const CurrentRow = Schema.Struct({
  id: RecipeId,
  revision_id: RecipeRevisionId,
  number: Schema.Int,
  version: AggregateVersion,
  content: RecipeContent,
  image: Schema.NullOr(RecipeImage),
  author_id: MemberId,
  created_at: Schema.DateTimeUtcFromDate,
  origin: StoredOrigin
})

/** One entry of a Recipe's history. A purged revision keeps its place but no content. */
export interface RevisionSummary {
  readonly id: RecipeRevisionId
  readonly number: number
  readonly content: Option.Option<RecipeContent>
  readonly image: Option.Option<RecipeImage>
  readonly createdAt: DateTime.Utc
  readonly origin: RecipeOrigin
}

const HistoryRow = Schema.Struct({
  id: RecipeRevisionId,
  number: Schema.Int,
  content: Schema.NullOr(RecipeContent),
  image: Schema.NullOr(RecipeImage),
  created_at: Schema.DateTimeUtcFromDate,
  origin: StoredOrigin
})

const encodeContent = Schema.encodeEffect(RecipeContent)
const encodeImage = Schema.encodeEffect(RecipeImage)

/**
 * A Recipe's state in an AgentCheckpoint entry: its content, plus its photo when it has one, so
 * undo puts both back.
 */
const SnapshotImage = Schema.Struct({ image: Schema.optionalKey(RecipeImage) })

const snapshot = Effect.fnUntraced(function* (content: RecipeContent, image: Option.Option<RecipeImage>) {
  const encoded = yield* encodeContent(content)
  return Option.isNone(image) ? encoded : { ...encoded, image: yield* encodeImage(image.value) }
})

export class RecipeRepository extends Context.Service<
  RecipeRepository,
  {
    /** Creates a Recipe with its first revision, and its photo when it has one already. */
    readonly create: (
      content: RecipeContent,
      image?: Option.Option<RecipeImage>
    ) => Effect.Effect<StoredRecipe, never, ChangeContext>
    /** The Recipe with its current content. A deleted Recipe is not found. */
    readonly get: (id: RecipeId) => Effect.Effect<StoredRecipe, NotFound>
    /**
     * The only way to change a Recipe's content: appends a revision based on `expected`, the
     * revision the writer read. When another write got there first, nothing changes and the
     * result is a `RevisionConflict`. The photo stays unless `image` is given.
     */
    readonly revise: (
      id: RecipeId,
      expected: RecipeRevisionId,
      content: RecipeContent,
      image?: Option.Option<RecipeImage>
    ) => Effect.Effect<StoredRecipe, NotFound | RevisionConflict, ChangeContext>
    /** Deletes a Recipe as a tombstone, so undo can restore it. */
    readonly remove: (
      id: RecipeId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
    /** Every revision, oldest first. */
    readonly history: (id: RecipeId) => Effect.Effect<readonly RevisionSummary[], NotFound>
    /**
     * The Household's live Recipes, most recently revised first, at most `limit`. With a `query`,
     * only those whose title contains it, in any case.
     */
    readonly list: (options: {
      readonly query: Option.Option<string>
      readonly limit: number
    }) => Effect.Effect<readonly StoredRecipe[]>
    /**
     * The Household's soft-deleted Recipes still within the 7-day undo window whose content has
     * not been purged yet, most recently deleted first.
     */
    readonly listDeleted: (options?: { readonly limit?: number }) => Effect.Effect<readonly StoredRecipe[]>
    /**
     * Brings back a deleted Recipe, with the content it had, as a new revision based on `expected`,
     * the version it was deleted at.
     */
    readonly undelete: (
      id: RecipeId,
      expected: AggregateVersion
    ) => Effect.Effect<StoredRecipe, NotFound | RevisionConflict, ChangeContext>
  }
>()("@refood/db/RecipeRepository") {}

const toStored = (row: typeof CurrentRow.Type): StoredRecipe => ({
  id: row.id,
  revisionId: row.revision_id,
  revisionNumber: row.number,
  version: row.version,
  content: row.content,
  image: Option.fromNullOr(row.image),
  authorId: row.author_id,
  revisedAt: row.created_at,
  origin: originOf(row.origin)
})

/** Reads the current row inside a transaction, locking it, whether or not it is deleted. */
const lockRecipe = Effect.fnUntraced(function* (id: RecipeId) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql<{ version: number; current_revision_id: string; deleted: boolean }>`
    SELECT version, current_revision_id, deleted_at IS NOT NULL AS deleted FROM recipes
    WHERE id = ${id} AND household_id = ${scope.householdId}
    FOR UPDATE
  `
  const row = rows[0]
  return row === undefined
    ? Option.none()
    : Option.some({
        version: AggregateVersion.make(row.version),
        currentRevisionId: RecipeRevisionId.make(row.current_revision_id),
        deleted: row.deleted
      })
})

/** Locks a Recipe that is not deleted, or fails with `NotFound`. */
const lockLiveRecipe = (id: RecipeId) =>
  lockRecipe(id).pipe(
    Effect.map(Option.filter((row) => !row.deleted)),
    Effect.flatMap((row) => Effect.fromOption(row, () => new NotFound({ kind: "Recipe" })))
  )

const readCurrent = Effect.fnUntraced(function* (id: RecipeId) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql`
    SELECT r.id, v.id AS revision_id, v.number, r.version, v.content, v.image, v.author_id, v.created_at, v.origin
    FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
    WHERE r.id = ${id} AND r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
  `
  const decoded = yield* Effect.transposeOption(
    Option.map(Option.fromNullishOr(rows[0]), Schema.decodeUnknownEffect(CurrentRow))
  )
  return Option.map(decoded, toStored)
})

/**
 * Appends a revision and moves the Recipe to it, returning the new version and the new state. The
 * current photo is carried over unless `image` is given. Runs inside the caller's transaction.
 */
const appendRevision = Effect.fnUntraced(function* (
  id: RecipeId,
  content: RecipeContent,
  version: AggregateVersion,
  undelete: boolean,
  writer: RecipeOrigin,
  image?: Option.Option<RecipeImage>
) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  // Words from outside stay outside, whoever edits them later: the new revision is never cleaner
  // than the one it follows.
  const previous = yield* sql<{ origin: unknown }>`
    SELECT v.origin FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id WHERE r.id = ${id}
  `
  const kept = yield* Schema.decodeUnknownEffect(StoredOrigin)(previous[0]?.origin ?? null)
  const origin = mixedOrigin(originOf(kept), writer)
  const encoded = yield* encodeContent(content)
  const encodedImage = image === undefined ? undefined : yield* Effect.transposeOption(Option.map(image, encodeImage))
  const replaced = encodedImage === undefined ? Option.none() : Option.some(Option.getOrNull(encodedImage))
  const inserted = yield* sql<{ id: string; image: unknown }>`
    INSERT INTO recipe_revisions (id, recipe_id, number, content, image, author_id, origin)
    VALUES (
      gen_random_uuid(),
      ${id},
      (SELECT coalesce(max(number), 0) + 1 FROM recipe_revisions WHERE recipe_id = ${id}),
      ${JSON.stringify(encoded)}::jsonb,
      ${Option.match(replaced, {
        onNone: () =>
          sql`(SELECT v.image FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id WHERE r.id = ${id})`,
        onSome: (value) => sql`${value === null ? null : JSON.stringify(value)}::jsonb`
      })},
      ${scope.memberId},
      ${origin}
    )
    RETURNING id, image
  `
  const revisionId = inserted[0]?.id ?? ""
  const after = nextVersion(version)
  yield* sql`
    UPDATE recipes SET current_revision_id = ${revisionId}, version = ${after},
      deleted_at = CASE WHEN ${undelete} THEN NULL ELSE deleted_at END
    WHERE id = ${id} AND household_id = ${scope.householdId}
  `
  const stored = yield* Schema.decodeUnknownEffect(Schema.NullOr(RecipeImage))(inserted[0]?.image)
  return { after, state: yield* snapshot(content, Option.fromNullOr(stored)) }
})

/**
 * Undo's restore step for a Recipe, run inside the undo transaction. `before` is the content to put
 * back, or none when undo removes a Recipe that the checkpoint created. Returns the change, so the
 * undo can record it as a checkpoint of its own.
 */
export const restoreRecipe = Effect.fnUntraced(function* (
  id: RecipeId,
  before: Option.Option<unknown>,
  basedOn: AggregateVersion
) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const current = yield* readCurrent(id)
  const currentState = yield* Effect.transposeOption(
    Option.map(current, (recipe) => snapshot(recipe.content, recipe.image))
  )
  if (Option.isNone(before)) {
    const after = nextVersion(basedOn)
    yield* sql`
      UPDATE recipes SET deleted_at = now(), version = ${after}
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    return { before: currentState, after: Option.none(), versionAfter: after }
  }
  const content = yield* Schema.decodeUnknownEffect(RecipeContent)(before.value)
  const { image } = yield* Schema.decodeUnknownEffect(SnapshotImage)(before.value)
  const { after, state } = yield* appendRevision(
    id,
    content,
    basedOn,
    Option.isNone(current),
    // Undo brings back words the Recipe had before, and its origin never gets cleaner.
    "member",
    Option.fromUndefinedOr(image)
  )
  return { before: currentState, after: Option.some(state), versionAfter: after }
})

/**
 * The repository for one Household. An app that serves many Households builds one per request
 * from the request's `HouseholdScope`; building it only captures the client and the scope.
 */
export const makeRecipeRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  // Database failures are not something a caller can act on, so they become defects here and
  // are reported by the app's edge. Schema failures on the way out mean a row the domain could
  // not have written, which is a defect too.
  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const get = Effect.fn("RecipeRepository.get")((id: RecipeId) =>
    run(
      readCurrent(id).pipe(
        Effect.flatMap(
          Option.match({ onNone: () => Effect.fail(new NotFound({ kind: "Recipe" })), onSome: Effect.succeed })
        )
      )
    )
  )

  const create = Effect.fn("RecipeRepository.create")(
    (content: RecipeContent, image: Option.Option<RecipeImage> = Option.none()) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const ids = yield* sql<{ recipe: string; revision: string }>`
              SELECT gen_random_uuid() AS recipe, gen_random_uuid() AS revision
            `
            const recipeId = RecipeId.make(ids[0]?.recipe ?? "")
            const revisionId = ids[0]?.revision ?? ""
            const encoded = yield* encodeContent(content)
            const encodedImage = yield* Effect.transposeOption(Option.map(image, encodeImage))
            const { origin } = yield* ChangeContext
            yield* sql`
              INSERT INTO recipes (id, household_id, current_revision_id, version)
              VALUES (${recipeId}, ${scope.householdId}, ${revisionId}, 0)
            `
            yield* sql`
              INSERT INTO recipe_revisions (id, recipe_id, number, content, image, author_id, origin)
              VALUES (${revisionId}, ${recipeId}, 1, ${JSON.stringify(encoded)}::jsonb,
                ${Option.match(encodedImage, { onNone: () => null, onSome: (value) => JSON.stringify(value) })}::jsonb,
                ${scope.memberId}, ${origin})
            `
            yield* recordChange({
              ref: { kind: "Recipe", id: recipeId },
              before: Option.none(),
              after: Option.some(yield* snapshot(content, image)),
              versionAfter: AggregateVersion.make(0)
            })
            const stored = yield* readCurrent(recipeId)
            return yield* Effect.fromOption(stored).pipe(Effect.orDie)
          })
        )
      )
  )

  const revise = Effect.fn("RecipeRepository.revise")(
    (id: RecipeId, expected: RecipeRevisionId, content: RecipeContent, image?: Option.Option<RecipeImage>) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const locked = yield* lockLiveRecipe(id)
            if (locked.currentRevisionId !== expected) {
              yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: locked.version }))
            }
            const before = yield* readCurrent(id)
            const beforeState = yield* Effect.transposeOption(
              Option.map(before, (recipe) => snapshot(recipe.content, recipe.image))
            )
            const { origin } = yield* ChangeContext
            const { after, state } = yield* appendRevision(id, content, locked.version, false, origin, image)
            yield* recordChange({
              ref: { kind: "Recipe", id },
              before: beforeState,
              after: Option.some(state),
              versionAfter: after
            })
            // A photo given by anyone ends the lookups still to bring one, so that none comes back
            // after it is undone.
            if (image !== undefined && Option.isSome(image)) {
              yield* sql`
                DELETE FROM photo_lookups
                WHERE recipe_id = ${id} OR card_id IN (SELECT id FROM chat_cards WHERE saved_recipe_id = ${id})
              `
            }
            const stored = yield* readCurrent(id)
            return yield* Effect.fromOption(stored).pipe(Effect.orDie)
          })
        )
      )
  )

  const remove = Effect.fn("RecipeRepository.remove")((id: RecipeId, expected: AggregateVersion) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const locked = yield* lockLiveRecipe(id)
          if (locked.version !== expected) {
            yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: locked.version }))
          }
          const before = yield* readCurrent(id)
          const beforeState = yield* Effect.transposeOption(
            Option.map(before, (recipe) => snapshot(recipe.content, recipe.image))
          )
          const after = nextVersion(locked.version)
          yield* sql`
              UPDATE recipes SET deleted_at = now(), version = ${after}
              WHERE id = ${id} AND household_id = ${scope.householdId}
            `
          yield* recordChange({
            ref: { kind: "Recipe", id },
            before: beforeState,
            after: Option.none(),
            versionAfter: after
          })
        })
      )
    )
  )

  const history = Effect.fn("RecipeRepository.history")((id: RecipeId) =>
    run(
      Effect.gen(function* () {
        const rows = yield* sql`
            SELECT v.id, v.number, v.content, v.image, v.created_at, v.origin
            FROM recipe_revisions v JOIN recipes r ON r.id = v.recipe_id
            WHERE r.id = ${id} AND r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
            ORDER BY v.number
          `
        if (rows.length === 0) {
          yield* Effect.fail(new NotFound({ kind: "Recipe" }))
        }
        const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(HistoryRow))(rows)
        return decoded.map((row) => ({
          id: row.id,
          number: row.number,
          content: Option.fromNullishOr(row.content),
          image: Option.fromNullOr(row.image),
          createdAt: row.created_at,
          origin: originOf(row.origin)
        }))
      })
    )
  )

  const list = Effect.fn("RecipeRepository.list")(
    (options: { readonly query: Option.Option<string>; readonly limit: number }) =>
      run(
        Effect.gen(function* () {
          const limit = Math.min(100, Math.max(0, Math.trunc(options.limit)))
          // The query is matched as text: LIKE's own wildcards in it are escaped.
          const pattern = Option.map(options.query, (query) => `%${query.replace(/[\\%_]/gu, (char) => `\\${char}`)}%`)
          const rows = yield* sql`
              SELECT r.id, v.id AS revision_id, v.number, r.version, v.content, v.image, v.author_id, v.created_at, v.origin
              FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
              WHERE r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
                ${Option.match(pattern, { onNone: () => sql``, onSome: (value) => sql`AND v.content->>'title' ILIKE ${value}` })}
              ORDER BY v.created_at DESC, r.id
              LIMIT ${limit}
            `
          const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(CurrentRow))(rows)
          return decoded.map(toStored)
        })
      )
  )

  const listDeleted = Effect.fn("RecipeRepository.listDeleted")((options?: { readonly limit?: number }) =>
    run(
      Effect.gen(function* () {
        const limit = Math.min(100, Math.max(0, Math.trunc(options?.limit ?? 50)))
        const rows = yield* sql`
            SELECT r.id, v.id AS revision_id, v.number, r.version, v.content, v.image, v.author_id, v.created_at, v.origin
            FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
            WHERE r.household_id = ${scope.householdId}
              AND r.deleted_at IS NOT NULL
              AND r.deleted_at >= now() - interval '7 days'
              AND v.content IS NOT NULL
            ORDER BY r.deleted_at DESC, r.id
            LIMIT ${limit}
          `
        const decoded = yield* Schema.decodeUnknownEffect(Schema.Array(CurrentRow))(rows)
        return decoded.map(toStored)
      })
    )
  )

  const undelete = Effect.fn("RecipeRepository.undelete")((id: RecipeId, expected: AggregateVersion) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const locked = yield* lockRecipe(id).pipe(
            Effect.map(Option.filter((row) => row.deleted)),
            Effect.flatMap((row) => Effect.fromOption(row, () => new NotFound({ kind: "Recipe" })))
          )
          if (locked.version !== expected) {
            yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: locked.version }))
          }
          const rows = yield* sql`SELECT content FROM recipe_revisions WHERE id = ${locked.currentRevisionId}`
          const kept = rows[0]?.["content"]
          // The purge job clears a long-deleted Recipe's content; then there is nothing to bring back.
          if (kept === null || kept === undefined) {
            yield* Effect.fail(new NotFound({ kind: "RecipeRevision" }))
          }
          const content = yield* Schema.decodeUnknownEffect(RecipeContent)(kept)
          const { origin } = yield* ChangeContext
          const { after, state } = yield* appendRevision(id, content, locked.version, true, origin)
          yield* recordChange({
            ref: { kind: "Recipe", id },
            before: Option.none(),
            after: Option.some(state),
            versionAfter: after
          })
          const stored = yield* readCurrent(id)
          return yield* Effect.fromOption(stored).pipe(Effect.orDie)
        })
      )
    )
  )

  return RecipeRepository.of({ create, get, revise, remove, history, list, listDeleted, undelete })
})

export const RecipeRepositoryLive = Layer.effect(RecipeRepository, makeRecipeRepository)
