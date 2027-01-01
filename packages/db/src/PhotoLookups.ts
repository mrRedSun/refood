import {
  ChatCardId,
  type ChatViewer,
  Dish,
  HouseholdId,
  MemberId,
  PhotoSourceAnswers,
  PhotoSourcePauses,
  PhotoTarget,
  RecipeId,
  type RecipeImage,
  RecipeRevisionId,
  ToolCard
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Match, Option, Schema } from "effect"
import { SqlClient, type Statement } from "effect/sql"
import { attachAsMember, attachInCheckpoint, attachSavedPhoto } from "./Suggestions.ts"

/** A dish that is still without its photo, and who it is looked for. */
export interface PhotoLookup {
  readonly id: string
  readonly viewer: ChatViewer
  readonly target: PhotoTarget
  readonly dish: Dish
  /** Later tries made, this one included. */
  readonly attempts: number
  readonly createdAt: DateTime.Utc
}

/**
 * Photo lookups that are not settled yet. It serves a background job as well as turns, so each
 * lookup carries its own Household.
 */
export class PhotoLookupStore extends Context.Service<
  PhotoLookupStore,
  {
    /**
     * Keeps a lookup for `target`, replacing any earlier one, to be tried at `due` unless it is
     * settled before. None when the target is gone, so there is nothing to keep.
     */
    readonly open: (lookup: {
      readonly viewer: ChatViewer
      readonly target: PhotoTarget
      readonly dish: Dish
      readonly now: DateTime.Utc
      readonly due: DateTime.Utc
    }) => Effect.Effect<Option.Option<string>>
    /** Ends a lookup: its photo arrived, nothing was found, or it is given up. */
    readonly settle: (id: string) => Effect.Effect<void>
    /**
     * Keeps a lookup that found nothing until `until` without trying it again, so that a Recipe
     * opened again that day starts none. It is settled once due.
     */
    readonly rest: (id: string, until: DateTime.Utc) => Effect.Effect<void>
    /** Whether a lookup for the Recipe is kept: one is waiting to be tried, or found nothing lately. */
    readonly heldFor: (viewer: ChatViewer, recipeId: RecipeId) => Effect.Effect<boolean>
    readonly postpone: (id: string, due: DateTime.Utc) => Effect.Effect<void>
    /**
     * Takes the lookup that has been due longest, counting the try. No other process gets it before
     * `leasedUntil`, by when a try that died is taken up again.
     */
    readonly claim: (now: DateTime.Utc, leasedUntil: DateTime.Utc) => Effect.Effect<Option.Option<PhotoLookup>>
    /**
     * Whether the target still waits for a photo: its card or Recipe is there, the Recipe unchanged,
     * and nobody gave it a photo.
     */
    readonly wanted: (lookup: PhotoLookup) => Effect.Effect<boolean>
    /**
     * The source pages of the photos that other cards of the target's thread and other Recipes of the
     * Household show. Those of the target itself, and of the Recipe saved from it, are left out.
     */
    readonly shownPhotos: (viewer: ChatViewer, target: PhotoTarget) => Effect.Effect<ReadonlySet<string>>
    /**
     * Puts the photo on the card and on the Recipe saved from it, or on the Recipe, unless the target
     * no longer waits for one. A Recipe takes it as a revision in the AgentCheckpoint that saved it.
     */
    readonly deliver: (lookup: PhotoLookup, photo: RecipeImage) => Effect.Effect<void>
    /**
     * Gives a Recipe that a Member opened the photo found for it, as their own change, unless it is
     * no longer at `revisionId` or has a photo. Answers whether it took it.
     */
    readonly give: (
      viewer: ChatViewer,
      recipeId: RecipeId,
      revisionId: RecipeRevisionId,
      photo: RecipeImage
    ) => Effect.Effect<boolean>
  }
>()("@refood/db/PhotoLookupStore") {}

const Row = Schema.Struct({
  id: Schema.String,
  household_id: HouseholdId,
  member_id: MemberId,
  card_id: Schema.NullOr(ChatCardId),
  recipe_id: Schema.NullOr(RecipeId),
  revision_id: Schema.NullOr(RecipeRevisionId),
  dish: Dish,
  attempts: Schema.Int,
  created_at: Schema.DateTimeUtcFromDate
})

const targetOf = (row: typeof Row.Type): PhotoTarget => {
  if (row.card_id !== null) {
    return PhotoTarget.cases.Card.make({ cardId: row.card_id })
  }
  if (row.recipe_id === null || row.revision_id === null) {
    // The table's checks allow no such row.
    throw new Error("a photo lookup names neither a card nor a Recipe")
  }
  return PhotoTarget.cases.Recipe.make({ recipeId: row.recipe_id, revisionId: row.revision_id })
}

const decodeShown = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ page: Schema.String })))

const encodeDish = Schema.encodeEffect(Dish)
const encodeCard = Schema.encodeEffect(ToolCard)
const decodeCard = Schema.decodeUnknownEffect(ToolCard)

const at = (time: DateTime.Utc) => DateTime.toDateUtc(time).toISOString()

/** Past every later try, so that the retry job settles a resting lookup without a search. */
const restingAttempts = 100

export const PhotoLookupStoreLive = Layer.effect(
  PhotoLookupStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(Effect.orDie, Effect.provideService(SqlClient.SqlClient, sql))

    /** The card, locked, when its thread is still there and it is a suggestion without a photo. */
    const waitingSuggestion = (cardId: ChatCardId) => sql<{ card: unknown }>`
      SELECT c.card FROM chat_cards c
      JOIN chat_threads t ON t.id = c.thread_id
      LEFT JOIN recipes r ON r.id = c.saved_recipe_id AND r.deleted_at IS NULL
      LEFT JOIN recipe_revisions v ON v.id = r.current_revision_id
      WHERE c.id = ${cardId}
        AND c.card->>'_tag' = 'Suggestion'
        AND c.card->>'photo' IS NULL
        AND t.deleted_at IS NULL
        AND v.image IS NULL
      FOR UPDATE OF c
    `

    /** The Recipe, while it is live, at this revision and without a photo. */
    const waitingRecipe = (household: HouseholdId, recipeId: RecipeId, revisionId: RecipeRevisionId) => sql`
      SELECT 1 FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
      WHERE r.id = ${recipeId} AND r.household_id = ${household} AND r.deleted_at IS NULL
        AND r.current_revision_id = ${revisionId} AND v.image IS NULL
    `

    const open = Effect.fn("PhotoLookupStore.open")(function* (lookup: {
      readonly viewer: ChatViewer
      readonly target: PhotoTarget
      readonly dish: Dish
      readonly now: DateTime.Utc
      readonly due: DateTime.Utc
    }) {
      const dish = JSON.stringify(yield* run(encodeDish(lookup.dish)))
      const { householdId, memberId } = lookup.viewer
      const rows = yield* run(
        Match.valueTags(lookup.target, {
          Card: ({ cardId }) => sql<{ id: string }>`
            INSERT INTO photo_lookups (household_id, member_id, card_id, dish, created_at, due_at)
            SELECT ${householdId}, ${memberId}, c.id, ${dish}::jsonb, ${at(lookup.now)}::timestamptz,
              ${at(lookup.due)}::timestamptz
            FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
            WHERE c.id = ${cardId} AND t.household_id = ${householdId}
            ON CONFLICT (card_id) DO UPDATE
            SET dish = EXCLUDED.dish, attempts = 0, created_at = EXCLUDED.created_at, due_at = EXCLUDED.due_at
            RETURNING id
          `,
          Recipe: ({ recipeId, revisionId }) => sql<{ id: string }>`
            INSERT INTO photo_lookups
              (household_id, member_id, recipe_id, revision_id, dish, created_at, due_at)
            SELECT ${householdId}, ${memberId}, r.id, ${revisionId}, ${dish}::jsonb,
              ${at(lookup.now)}::timestamptz, ${at(lookup.due)}::timestamptz
            FROM recipes r WHERE r.id = ${recipeId} AND r.household_id = ${householdId}
            ON CONFLICT (recipe_id) DO UPDATE
            SET revision_id = EXCLUDED.revision_id, dish = EXCLUDED.dish, attempts = 0,
              created_at = EXCLUDED.created_at, due_at = EXCLUDED.due_at
            RETURNING id
          `
        })
      )
      return Option.map(Option.fromNullishOr(rows[0]), (row) => row.id)
    })

    const settle = Effect.fn("PhotoLookupStore.settle")((id: string) =>
      Effect.asVoid(run(sql`DELETE FROM photo_lookups WHERE id = ${id}`))
    )

    const postpone = Effect.fn("PhotoLookupStore.postpone")((id: string, due: DateTime.Utc) =>
      Effect.asVoid(run(sql`UPDATE photo_lookups SET due_at = ${at(due)}::timestamptz WHERE id = ${id}`))
    )

    // Tries past the last one: once due, the retry job settles it without a search.
    const rest = Effect.fn("PhotoLookupStore.rest")((id: string, until: DateTime.Utc) =>
      Effect.asVoid(
        run(
          sql`UPDATE photo_lookups SET due_at = ${at(until)}::timestamptz, attempts = ${restingAttempts} WHERE id = ${id}`
        )
      )
    )

    const heldFor = Effect.fn("PhotoLookupStore.heldFor")((viewer: ChatViewer, recipeId: RecipeId) =>
      Effect.map(
        run(sql`
          SELECT 1 FROM photo_lookups WHERE recipe_id = ${recipeId} AND household_id = ${viewer.householdId}
        `),
        (rows) => rows.length > 0
      )
    )

    const claim = Effect.fn("PhotoLookupStore.claim")(function* (now: DateTime.Utc, leasedUntil: DateTime.Utc) {
      const rows = yield* run(sql`
        UPDATE photo_lookups SET attempts = attempts + 1, due_at = ${at(leasedUntil)}::timestamptz
        WHERE id = (
          SELECT id FROM photo_lookups WHERE due_at <= ${at(now)}::timestamptz
          ORDER BY due_at, id LIMIT 1 FOR UPDATE SKIP LOCKED
        )
        RETURNING id, household_id, member_id, card_id, recipe_id, revision_id, dish, attempts, created_at
      `)
      if (rows[0] === undefined) {
        return Option.none<PhotoLookup>()
      }
      const row = yield* Effect.orDie(Schema.decodeUnknownEffect(Row)(rows[0]))
      return Option.some<PhotoLookup>({
        id: row.id,
        viewer: { memberId: row.member_id, householdId: row.household_id },
        target: targetOf(row),
        dish: row.dish,
        attempts: row.attempts,
        createdAt: row.created_at
      })
    })

    const wanted = Effect.fn("PhotoLookupStore.wanted")((lookup: PhotoLookup) =>
      run(
        sql.withTransaction(
          Match.valueTags(lookup.target, {
            Card: ({ cardId }) => Effect.map(waitingSuggestion(cardId), (rows) => rows.length > 0),
            Recipe: ({ recipeId, revisionId }) =>
              Effect.map(waitingRecipe(lookup.viewer.householdId, recipeId, revisionId), (rows) => rows.length > 0)
          })
        )
      )
    )

    /** The current photos of the Household's Recipes, without `except`. */
    const recipePages = (household: HouseholdId, except: Statement.Fragment) => sql`
      SELECT v.image->>'sourceUrl' AS page
      FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
      WHERE r.household_id = ${household} AND r.deleted_at IS NULL AND v.image->>'sourceUrl' IS NOT NULL
        AND r.id IS DISTINCT FROM ${except}
    `

    const shownPhotos = Effect.fn("PhotoLookupStore.shownPhotos")(function* (viewer: ChatViewer, target: PhotoTarget) {
      const { householdId } = viewer
      const rows = yield* run(
        Match.valueTags(target, {
          Card: ({ cardId }) => sql`
            SELECT c.card->'photo'->>'sourceUrl' AS page
            FROM chat_cards own
            JOIN chat_threads t ON t.id = own.thread_id
            JOIN chat_cards c ON c.thread_id = own.thread_id AND c.id <> own.id
            WHERE own.id = ${cardId} AND t.household_id = ${householdId}
              AND c.card->'photo'->>'sourceUrl' IS NOT NULL
              AND (own.saved_recipe_id IS NULL OR c.card->>'recipeId' IS DISTINCT FROM own.saved_recipe_id::text)
            UNION
            ${recipePages(householdId, sql`(SELECT saved_recipe_id FROM chat_cards WHERE id = ${cardId})`)}
          `,
          Recipe: ({ recipeId }) => recipePages(householdId, sql`${recipeId}::uuid`)
        })
      )
      const shown = yield* Effect.orDie(decodeShown(rows))
      return new Set(shown.map(({ page }) => page))
    })

    const toCard = Effect.fnUntraced(function* (cardId: ChatCardId, photo: RecipeImage) {
      const rows = yield* waitingSuggestion(cardId)
      if (rows[0] === undefined) return
      const card = yield* decodeCard(rows[0].card)
      if (card._tag !== "Suggestion") return
      const encoded = JSON.stringify(yield* encodeCard({ ...card, photo: Option.some(photo) }))
      yield* sql`UPDATE chat_cards SET card = ${encoded}::jsonb WHERE id = ${cardId}`
      yield* attachSavedPhoto(cardId, photo)
    })

    const toRecipe = Effect.fnUntraced(function* (
      viewer: ChatViewer,
      recipeId: RecipeId,
      revisionId: RecipeRevisionId,
      photo: RecipeImage
    ) {
      const household = viewer.householdId
      if ((yield* waitingRecipe(household, recipeId, revisionId)).length === 0) return
      // The checkpoint of the turn that saved this revision, once that turn has closed it.
      const rows = yield* sql`
        SELECT k.id AS checkpoint_id, k.author_id, k.household_id, k.closed_at::text AS closed_at
        FROM checkpoint_entries e JOIN agent_checkpoints k ON k.id = e.checkpoint_id
        WHERE e.kind = 'Recipe' AND e.aggregate_id = ${recipeId}
          AND k.household_id = ${household} AND k.state = 'Closed'
        ORDER BY k.created_at DESC, e.position DESC
        LIMIT 1
        FOR UPDATE OF k
      `
      // A Recipe no turn ever changed, as one a Member wrote or one opened for its photo, takes it as
      // the Member's own change.
      const revised =
        rows[0] === undefined
          ? yield* attachAsMember(viewer, recipeId, revisionId, photo)
          : yield* attachInCheckpoint(rows[0], recipeId, revisionId, photo)
      if (Option.isNone(revised)) return
      // The chat's card of that Recipe shows the photo too.
      const cards = yield* sql<{ id: string; card: unknown }>`
        SELECT c.id, c.card FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
        WHERE t.household_id = ${household} AND c.card->>'_tag' = 'Recipe'
          AND c.card->>'recipeId' = ${recipeId} AND c.card->>'revisionId' = ${revisionId}
        FOR UPDATE OF c
      `
      for (const row of cards) {
        const card = yield* decodeCard(row.card)
        if (card._tag === "Recipe") {
          const encoded = JSON.stringify(
            yield* encodeCard({ ...card, revisionId: revised.value, photo: Option.some(photo) })
          )
          yield* sql`UPDATE chat_cards SET card = ${encoded}::jsonb WHERE id = ${row.id}`
        }
      }
    })

    const deliver = Effect.fn("PhotoLookupStore.deliver")((lookup: PhotoLookup, photo: RecipeImage) =>
      run(
        sql.withTransaction(
          Match.valueTags(lookup.target, {
            Card: ({ cardId }) => toCard(cardId, photo),
            Recipe: ({ recipeId, revisionId }) => toRecipe(lookup.viewer, recipeId, revisionId, photo)
          })
        )
      )
    )

    const give = Effect.fn("PhotoLookupStore.give")(
      (viewer: ChatViewer, recipeId: RecipeId, revisionId: RecipeRevisionId, photo: RecipeImage) =>
        Effect.map(run(attachAsMember(viewer, recipeId, revisionId, photo)), Option.isSome)
    )

    return PhotoLookupStore.of({ open, settle, rest, heldFor, postpone, claim, wanted, shownPhotos, deliver, give })
  })
)

const PauseRow = Schema.Struct({ source_group: Schema.String, until: Schema.DateTimeUtcFromDate })
const decodePauses = Schema.decodeUnknownEffect(Schema.Array(PauseRow))

export const PhotoSourcePausesLive = Layer.effect(
  PhotoSourcePauses,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    // A database that does not answer leaves each process with the pauses it saw itself.
    const unkept = (action: "read" | "keep") => Effect.logWarning("Photo source pauses are unavailable", { action })

    const read = sql`SELECT source_group, until FROM photo_source_pauses`.pipe(
      Effect.flatMap(decodePauses),
      Effect.map((rows) => new Map(rows.map((row) => [row.source_group, DateTime.toEpochMillis(row.until)] as const))),
      Effect.catch(() => Effect.as(unkept("read"), new Map<string, number>()))
    )

    const keep = (group: string, until: number) =>
      sql`
        INSERT INTO photo_source_pauses (source_group, until)
        VALUES (${group}, ${new Date(until).toISOString()}::timestamptz)
        ON CONFLICT (source_group) DO UPDATE SET until = greatest(photo_source_pauses.until, EXCLUDED.until)
      `.pipe(
        Effect.asVoid,
        Effect.catch(() => unkept("keep"))
      )

    return PhotoSourcePauses.of({ read, keep })
  })
)

const AnswerRows = Schema.Array(Schema.Struct({ answer: Schema.String }))
const decodeAnswers = Schema.decodeUnknownEffect(AnswerRows)

export const PhotoSourceAnswersLive = Layer.effect(
  PhotoSourceAnswers,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient

    const unkept = (action: "read" | "keep") => Effect.logWarning("Kept photo answers are unavailable", { action })
    const timestamp = (millis: number) => new Date(millis).toISOString()

    const read = (request: string, now: number) =>
      sql`
        SELECT answer FROM photo_source_answers
        WHERE request = ${request} AND expires_at > ${timestamp(now)}::timestamptz
      `.pipe(
        Effect.flatMap(decodeAnswers),
        Effect.map((rows) => Option.fromNullishOr(rows[0]?.answer)),
        Effect.catch(() => Effect.as(unkept("read"), Option.none<string>()))
      )

    const keep = (request: string, answer: string, until: number, now: number) =>
      Effect.andThen(
        sql`DELETE FROM photo_source_answers WHERE expires_at <= ${timestamp(now)}::timestamptz`,
        sql`
          INSERT INTO photo_source_answers (request, answer, expires_at)
          VALUES (${request}, ${answer}, ${timestamp(until)}::timestamptz)
          ON CONFLICT (request) DO UPDATE SET answer = EXCLUDED.answer, expires_at = EXCLUDED.expires_at
        `
      ).pipe(
        Effect.asVoid,
        Effect.catch(() => unkept("keep"))
      )

    return PhotoSourceAnswers.of({ read, keep })
  })
)
