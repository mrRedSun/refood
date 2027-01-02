import {
  AggregateVersion,
  allFinished,
  carryProgress,
  CookedInFuture,
  CoveredMeal,
  type DishFinish,
  editMealPrep,
  FinishedDish,
  type FinishDishes,
  finishDish,
  IsoDate,
  type LeftOutMeal,
  MealPrep,
  MealPrepArchived,
  MealPrepContent,
  type MealPrepEdit,
  MealPrepId,
  type MealPrepInput,
  MealPrepInvalid,
  MealPrepPartNotFound,
  MealPrepProblem,
  MealPrepRevisionId,
  mealsOfDish,
  MealSlotId,
  mixedOrigin,
  newPrepEnds,
  noProgress,
  type PantryItemId,
  type PantryRefusal,
  passFinished,
  PlannedMeal,
  type PlannedMeals,
  type PrepDish,
  type PrepEvent,
  type PrepKitchen,
  type PrepPlace,
  PrepProgress,
  RecipeId,
  RecipeOrigin,
  RecipeRevisionId,
  type Reservation,
  RevisionConflict,
  todayAt,
  UndoConflict,
  withPrepEvent,
  writeMealPrep,
  type WrittenPrep
} from "@refood/domain"
import { Context, DateTime, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { NotFound } from "./Errors.ts"
import { lockPantry, makePantryRepository } from "./Pantry.ts"
import { readySlot } from "./Plans.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

type Db = SqlClient.SqlClient | HouseholdScope

/**
 * What a MealPrep's checkpoint entries store. Its content is the revision's, which is never
 * rewritten, and how far the cook is through the steps is no part of what undo brings back.
 */
const PrepState = Schema.Struct({
  cookOn: IsoDate,
  revisionId: MealPrepRevisionId,
  finished: Schema.Array(FinishedDish),
  archivedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromString)
})
type PrepState = typeof PrepState.Type

const stateOf = ({ archivedAt, cookOn, finished, revisionId }: MealPrep): PrepState => ({
  cookOn,
  revisionId,
  finished,
  archivedAt
})

const asJson = <A>(schema: Schema.Codec<A, unknown>, value: A) =>
  Effect.map(Schema.encodeEffect(schema)(value), (encoded) => JSON.stringify(encoded))

const Finished = Schema.Array(FinishedDish)
const Covers = Schema.Array(CoveredMeal)

const prepSql: AggregateSql<PrepState, Db> = {
  kind: "MealPrep",
  state: PrepState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM meal_preps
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
    const rows = yield* sql<{ cook_on: string; revision_id: string; finished: unknown; archived_at: Date | null }>`
      SELECT to_char(cook_on, 'YYYY-MM-DD') AS cook_on, current_revision_id AS revision_id, finished, archived_at
      FROM meal_preps WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
      cookOn: row.cook_on,
      revisionId: row.revision_id,
      finished: row.finished,
      archivedAt: row.archived_at?.toISOString() ?? null
    }))
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const archivedAt = Option.getOrNull(Option.map(state.archivedAt, DateTime.formatIso))
    yield* sql`
      UPDATE meal_preps SET cook_on = ${state.cookOn}::date, current_revision_id = ${state.revisionId},
        finished = ${yield* asJson(Finished, state.finished)}::jsonb, archived_at = ${archivedAt}::timestamptz,
        version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

const Row = Schema.Struct({
  ...MealPrep.fields,
  archivedAt: Schema.OptionFromNullOr(Schema.DateTimeUtcFromDate)
})

const prepColumns = Effect.map(
  SqlClient.SqlClient,
  (sql) => sql`
    p.id, p.household_id AS "householdId", to_char(p.cook_on, 'YYYY-MM-DD') AS "cookOn", v.id AS "revisionId",
    v.content, v.origin, v.covers, p.finished, p.progress, p.archived_at AS "archivedAt", p.version`
)

/** A live MealPrep, or `NotFound`. */
const readPrep = Effect.fnUntraced(function* (id: MealPrepId) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql`
    SELECT ${yield* prepColumns}
    FROM meal_preps p JOIN meal_prep_revisions v ON v.id = p.current_revision_id
    WHERE p.id = ${id} AND p.household_id = ${scope.householdId} AND p.deleted_at IS NULL
  `
  const [prep] = yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows)
  return yield* Effect.fromOption(Option.fromUndefinedOr(prep), () => new NotFound({ kind: "MealPrep" }))
})

/** Locks a live MealPrep and reads it. */
const lockPrep = Effect.fnUntraced(function* (id: MealPrepId) {
  yield* prepSql.lock(id)
  return yield* readPrep(id)
})

/** Writes a revision, which the MealPrep still has to be moved to. */
const insertRevision = Effect.fnUntraced(function* (
  id: MealPrepId,
  { content, covers }: Pick<WrittenPrep, "content" | "covers">,
  origin: RecipeOrigin
) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql<{ id: string }>`
    INSERT INTO meal_prep_revisions (id, meal_prep_id, number, content, covers, author_id, origin)
    VALUES (
      gen_random_uuid(), ${id},
      (SELECT coalesce(max(number), 0) + 1 FROM meal_prep_revisions WHERE meal_prep_id = ${id}),
      ${yield* asJson(MealPrepContent, content)}::jsonb, ${yield* asJson(Covers, covers)}::jsonb,
      ${scope.memberId}, ${origin}
    )
    RETURNING id
  `
  return MealPrepRevisionId.make(rows[0]?.id ?? "")
})

const writeProgress = Effect.fnUntraced(function* (id: MealPrepId, progress: PrepProgress) {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  yield* sql`
    UPDATE meal_preps SET progress = ${yield* asJson(PrepProgress, progress)}::jsonb
    WHERE id = ${id} AND household_id = ${scope.householdId}
  `
})

/** The meals the dishes still to cook are for. */
const waitingMeals = ({ content, finished }: Pick<MealPrep, "content" | "finished">): readonly MealSlotId[] =>
  content.dishes
    .filter((_, dish) => !finished.some((entry) => entry.dish === dish))
    .flatMap((dish) => mealsOfDish(dish))

/**
 * Makes the Household's other writers of what MealPreps cover wait until the transaction ends, so
 * that no meal is cooked for twice. It is taken before any MealPrep's own lock.
 */
export const lockMealPreps = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  yield* sql`SELECT pg_advisory_xact_lock(hashtextextended(${`meal-preps:${scope.householdId}`}, 0))`
})

/** The Household's active MealPreps, by the day they are planned for. */
const readActive = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql`
    SELECT ${yield* prepColumns}
    FROM meal_preps p JOIN meal_prep_revisions v ON v.id = p.current_revision_id
    WHERE p.household_id = ${scope.householdId} AND p.deleted_at IS NULL AND p.archived_at IS NULL
    ORDER BY p.cook_on, p.created_at, p.id
  `
  return yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows)
})

/** Meals another active MealPrep still has to cook. */
const coveredElsewhere = Effect.fnUntraced(function* (but: Option.Option<MealPrepId>) {
  const active = yield* readActive
  return new Map(
    active
      .filter((prep) => !Option.contains(but, prep.id))
      .flatMap((prep) => waitingMeals(prep).map((slotId) => [slotId, prep.id] as const))
  )
})

/**
 * Undo's restore step for a MealPrep. Earlier content comes back as a new revision, with the
 * progress through the steps that read the same. Undo would not make two MealPreps cook one meal.
 */
export const restoreMealPrep = Effect.fnUntraced(function* (
  id: MealPrepId,
  before: Option.Option<unknown>,
  basedOn: AggregateVersion
) {
  if (Option.isNone(before)) {
    return yield* restoreRow(prepSql, id, before, basedOn)
  }
  const sql = yield* SqlClient.SqlClient
  const state = yield* Schema.decodeUnknownEffect(PrepState)(before.value)
  const revisions = yield* Schema.decodeUnknownEffect(
    Schema.Array(
      Schema.Struct({ id: MealPrepRevisionId, content: MealPrepContent, covers: Covers, origin: RecipeOrigin })
    )
  )(
    yield* sql`
    SELECT id, content, covers, origin FROM meal_prep_revisions WHERE meal_prep_id = ${id}
      AND (id = ${state.revisionId} OR id = (SELECT current_revision_id FROM meal_preps WHERE id = ${id}))
  `
  )
  const wanted = yield* Effect.orDie(
    Effect.fromOption(
      Option.fromUndefinedOr(revisions.find((revision) => revision.id === state.revisionId)),
      () => new Error("Checkpoint entry names a missing MealPrepRevision")
    )
  )
  if (Option.isNone(state.archivedAt)) {
    const elsewhere = yield* coveredElsewhere(Option.some(id))
    if (waitingMeals({ content: wanted.content, finished: state.finished }).some((slotId) => elsewhere.has(slotId))) {
      yield* Effect.fail(new UndoConflict({ changedSince: [{ kind: "MealPrep", id }] }))
    }
  }
  const replaced = revisions.find((revision) => revision.id !== state.revisionId)
  if (replaced === undefined) {
    return yield* restoreRow(prepSql, id, before, basedOn)
  }
  const revisionId = yield* insertRevision(id, wanted, mixedOrigin(wanted.origin, replaced.origin))
  const rows = yield* sql<{ progress: unknown }>`SELECT progress FROM meal_preps WHERE id = ${id}`
  const progress = yield* Schema.decodeUnknownEffect(PrepProgress)(rows[0]?.progress)
  yield* writeProgress(id, carryProgress(replaced.content.steps, wanted.content.steps, progress))
  const encoded = yield* Schema.encodeEffect(PrepState)({ ...state, revisionId })
  return yield* restoreRow(prepSql, id, Option.some(encoded), basedOn)
})

/** The planned meals with these ids, as they are now. One that is no longer planned is left out. */
const plannedMeals = Effect.fnUntraced(function* (ids: readonly MealSlotId[]) {
  if (ids.length === 0) {
    return new Map<MealSlotId, PlannedMeal>()
  }
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql`
    SELECT s.id AS "slotId", to_char(p.week_start + s.day, 'YYYY-MM-DD') AS date, s.meal, s.recipe_id AS "recipeId",
      r.current_revision_id AS "revisionId", s.servings,
      CASE WHEN s.eaten_by IS NULL THEN jsonb_build_object('_tag', 'Everyone')
        ELSE jsonb_build_object('_tag', 'Members', 'memberIds', to_jsonb(s.eaten_by::text[])) END AS "eatenBy",
      coalesce(s.state ->> '_tag', 'Uncooked') AS state, s.eaten
    FROM meal_slots s
      JOIN weekly_plans p ON p.id = s.weekly_plan_id
      LEFT JOIN recipes r ON r.id = s.recipe_id AND r.deleted_at IS NULL
    WHERE s.id IN ${sql.in([...new Set(ids)])} AND p.household_id = ${scope.householdId}
      AND s.deleted_at IS NULL AND p.deleted_at IS NULL
  `
  const meals = yield* Schema.decodeUnknownEffect(Schema.Array(PlannedMeal))(rows)
  return new Map<MealSlotId, PlannedMeal>(meals.map((meal) => [meal.slotId, meal]))
})

/** Live Recipes of the Household, with how many ingredients each lists. */
const liveRecipes = Effect.fnUntraced(function* (ids: readonly RecipeId[]) {
  if (ids.length === 0) {
    return new Map<RecipeId, { readonly revisionId: RecipeRevisionId; readonly ingredients: number }>()
  }
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const rows = yield* sql<{ id: string; revision_id: string; ingredients: number }>`
    SELECT r.id, v.id AS revision_id, jsonb_array_length(v.content -> 'ingredients') AS ingredients
    FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
    WHERE r.id IN ${sql.in([...new Set(ids)])} AND r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
    ORDER BY r.id FOR SHARE OF r
  `
  return new Map(
    rows.map((row) => [
      RecipeId.make(row.id),
      { revisionId: RecipeRevisionId.make(row.revision_id), ingredients: row.ingredients }
    ])
  )
})

/** What dishes are checked against, read now. */
const readKitchen = Effect.fnUntraced(function* (
  dishes: readonly { readonly foods: PrepDish["foods"]; readonly recipeId?: RecipeId }[],
  cookOn: IsoDate,
  but: Option.Option<MealPrepId>
) {
  const meals = yield* plannedMeals(dishes.flatMap((dish) => mealsOfDish(dish)))
  const recipes = yield* liveRecipes([
    ...dishes.flatMap((dish) => dish.recipeId ?? []),
    ...[...meals.values()].flatMap((meal) => Option.toArray(meal.recipeId))
  ])
  const kitchen: PrepKitchen = { cookOn, meals, recipes, elsewhere: yield* coveredElsewhere(but) }
  return kitchen
})

/** A MealPrep with the meals it covers as the plan has them now, which `planChanges` compares. */
export interface PrepWithMeals {
  readonly prep: MealPrep
  readonly meals: PlannedMeals
}

/** A change to a MealPrep: another day, other content, or both. */
export interface PrepChange extends MealPrepEdit {
  readonly cookOn?: IsoDate | undefined
}

/** What to look for: the active MealPreps or the archived ones, each with every one of `words` in its names. */
export interface PrepQuery {
  readonly archived: boolean
  readonly words: readonly string[]
  readonly limit: number
}

type Changed<E> = Effect.Effect<PrepWithMeals, NotFound | E, ChangeContext>

/**
 * The Household's MealPreps. Its dishes may be for live meals of that Household only, and a meal
 * waits for one active MealPrep at most.
 */
export class MealPrepRepository extends Context.Service<
  MealPrepRepository,
  {
    readonly create: (
      input: MealPrepInput,
      cookOn: IsoDate
    ) => Effect.Effect<PrepWithMeals, MealPrepInvalid, ChangeContext>
    readonly get: (id: MealPrepId) => Effect.Effect<PrepWithMeals, NotFound>
    /** Every active MealPrep, by the day it is planned for. */
    readonly active: Effect.Effect<readonly PrepWithMeals[]>
    /** Active ones by day, archived ones newest first. */
    readonly find: (query: PrepQuery) => Effect.Effect<readonly PrepWithMeals[]>
    /** Changes an active MealPrep. New content is a new revision that keeps the progress through unchanged steps. */
    readonly change: (
      id: MealPrepId,
      expected: AggregateVersion,
      change: PrepChange
    ) => Changed<RevisionConflict | MealPrepArchived | MealPrepInvalid>
    /**
     * Records what happened at the stove, for every device of the Household. Events apply one after
     * another and make no new version, so two cooks' devices never conflict.
     */
    readonly progress: (
      id: MealPrepId,
      revisionId: MealPrepRevisionId,
      event: PrepEvent
    ) => Effect.Effect<MealPrep, NotFound | RevisionConflict | MealPrepArchived | MealPrepPartNotFound>
    /**
     * Finishes dishes: their meals get their state, and the food goes into the Pantry, held for
     * them, all or nothing. A dish that is already finished is passed over, so saying it again
     * counts nothing twice. The MealPrep is archived with its last dish.
     */
    readonly finish: (
      id: MealPrepId,
      request: FinishDishes
    ) => Effect.Effect<
      PrepWithMeals & { readonly leftOut: readonly LeftOutMeal[] },
      NotFound | RevisionConflict | MealPrepArchived | MealPrepPartNotFound | CookedInFuture | PantryRefusal,
      ChangeContext
    >
    /** Archives it as it is. Dishes not finished change nothing. */
    readonly end: (id: MealPrepId) => Changed<never>
    /** Takes an archived MealPrep up where it was left, unless another one cooks its meals by now. */
    readonly resume: (id: MealPrepId) => Changed<MealPrepInvalid>
    /** Goes back to the first step. Finished dishes stay finished, and so do their meals and food. */
    readonly startOver: (id: MealPrepId) => Changed<MealPrepInvalid>
    /**
     * Deletes a MealPrep at `expected`, active or archived, as a tombstone that Undo brings back with
     * its progress. Its meals wait for their own day again, and food it put in the Pantry stays.
     * Its timers stop telling anyone. One that is gone already, or another Household's, is
     * `NotFound`, so deleting twice changes nothing.
     */
    readonly remove: (
      id: MealPrepId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
  }
>()("@refood/db/MealPrepRepository") {}

/** A `MealPrepRepository` for the `HouseholdScope` in context, which it captures. */
export const makeMealPrepRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope
  const pantry = yield* makePantryRepository

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const withMeals = Effect.fnUntraced(function* (preps: readonly MealPrep[]) {
    const meals = yield* plannedMeals(preps.flatMap((prep) => prep.covers.map(({ slotId }) => slotId)))
    return preps.map((prep): PrepWithMeals => ({
      prep,
      meals: new Map(
        prep.covers.flatMap(({ slotId }) => {
          const meal = meals.get(slotId)
          return meal === undefined ? [] : [[slotId, meal] as const]
        })
      )
    }))
  })

  const current = Effect.fnUntraced(function* (id: MealPrepId) {
    const prep = yield* readPrep(id)
    const meals = yield* plannedMeals(prep.covers.map(({ slotId }) => slotId))
    return { prep, meals }
  })

  /** Writes a MealPrep that is locked, when the change left anything else than it was. */
  const save = (prep: MealPrep, state: PrepState) =>
    updateState(prepSql, prep.id, prep.version, state).pipe(
      // The row is locked at the version it was read at.
      Effect.catchTags({ NotFound: Effect.die, RevisionConflict: Effect.die })
    )

  const create = Effect.fn("MealPrepRepository.create")((input: MealPrepInput, cookOn: IsoDate) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* lockMealPreps
          const kitchen = yield* readKitchen(input.dishes, cookOn, Option.none())
          const written = yield* Effect.fromResult(writeMealPrep(input, kitchen))
          const { origin } = yield* ChangeContext
          const ids = yield* sql<{ id: string }>`SELECT gen_random_uuid() AS id`
          const id = MealPrepId.make(ids[0]?.id ?? "")
          const revisionId = yield* insertRevision(id, written, origin)
          yield* sql`
            INSERT INTO meal_preps (id, household_id, cook_on, current_revision_id)
            VALUES (${id}, ${scope.householdId}, ${cookOn}::date, ${revisionId})
          `
          yield* recordCreate(prepSql, id, { cookOn, revisionId, finished: [], archivedAt: Option.none() })
          return yield* Effect.orDie(current(id))
        })
      )
    )
  )

  const get = Effect.fn("MealPrepRepository.get")((id: MealPrepId) => run(current(id)))

  const active = run(Effect.flatMap(readActive, withMeals)).pipe(Effect.withSpan("MealPrepRepository.active"))

  const find = Effect.fn("MealPrepRepository.find")(({ archived, limit, words }: PrepQuery) =>
    run(
      Effect.gen(function* () {
        const order = archived ? sql`p.archived_at DESC, p.id` : sql`p.cook_on, p.created_at, p.id`
        const rows = yield* sql`
          SELECT ${yield* prepColumns}
          FROM meal_preps p JOIN meal_prep_revisions v ON v.id = p.current_revision_id
          WHERE p.household_id = ${scope.householdId} AND p.deleted_at IS NULL
            AND (p.archived_at IS NOT NULL) = ${archived}
            AND NOT EXISTS (
              SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify(words)}::jsonb) AS word
              WHERE strpos(
                lower(concat_ws(' ', v.content ->> 'title',
                  (SELECT string_agg(dish ->> 'name', ' ') FROM jsonb_array_elements(v.content -> 'dishes') AS dish))),
                lower(word)
              ) = 0
            )
          ORDER BY ${order}
          LIMIT ${Math.min(100, Math.max(0, Math.trunc(limit)))}
        `
        return yield* withMeals(yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows))
      })
    )
  )

  const change = Effect.fn("MealPrepRepository.change")(
    (id: MealPrepId, expected: AggregateVersion, { cookOn: day, ...edit }: PrepChange) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            yield* lockMealPreps
            const prep = yield* lockPrep(id)
            if (prep.version !== expected) {
              yield* Effect.fail(new RevisionConflict({ kind: "MealPrep", current: prep.version }))
            }
            if (Option.isSome(prep.archivedAt)) {
              yield* Effect.fail(new MealPrepArchived())
            }
            const cookOn = day ?? prep.cookOn
            if (Object.keys(edit).length === 0) {
              if (cookOn !== prep.cookOn) {
                yield* save(prep, { ...stateOf(prep), cookOn })
              }
              return yield* Effect.orDie(current(id))
            }
            const kitchen = yield* readKitchen(edit.dishes ?? [], cookOn, Option.some(id))
            const written = yield* Effect.fromResult(editMealPrep(prep, edit, kitchen))
            const { origin } = yield* ChangeContext
            // Words from outside stay outside, whoever edits them later.
            const revisionId = yield* insertRevision(id, written, mixedOrigin(prep.origin, origin))
            yield* writeProgress(id, carryProgress(prep.content.steps, written.content.steps, prep.progress))
            yield* save(prep, { ...stateOf(prep), cookOn, revisionId, finished: written.finished })
            return yield* Effect.orDie(current(id))
          })
        )
      )
  )

  const progress = Effect.fn("MealPrepRepository.progress")(
    (id: MealPrepId, revisionId: MealPrepRevisionId, event: PrepEvent) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const prep = yield* lockPrep(id)
            yield* checkRevision(prep, revisionId)
            if (Option.isSome(prep.archivedAt)) {
              yield* Effect.fail(new MealPrepArchived())
            }
            const now = yield* DateTime.now
            const next = yield* Effect.fromResult(withPrepEvent(prep.content.steps, prep.progress, event, now))
            yield* writeProgress(id, next)
            // Whoever set the timer is the one told of its end.
            for (const endsAt of newPrepEnds(prep.progress, next)) {
              yield* sql`
                INSERT INTO meal_prep_timers (meal_prep_id, ends_at, member_id)
                VALUES (${id}, ${DateTime.toDateUtc(endsAt)}, ${scope.memberId})
                ON CONFLICT (meal_prep_id, ends_at) DO NOTHING
              `
            }
            return { ...prep, progress: next }
          })
        )
      )
  )

  /** The live or removed meals with these ids, as long as they are the Household's. */
  const ownSlots = (ids: readonly MealSlotId[]) => sql`
    meal_slots s JOIN weekly_plans p ON p.id = s.weekly_plan_id
    WHERE s.id IN ${sql.in(ids)} AND p.household_id = ${scope.householdId}
  `

  // Plans, Recipes, slots and then the Pantry: the order undo takes them in.
  const lockPlans = (ids: readonly MealSlotId[]) =>
    ids.length === 0
      ? Effect.void
      : sql`SELECT id FROM weekly_plans WHERE id IN (SELECT p.id FROM ${ownSlots(ids)}) ORDER BY id FOR SHARE`

  const lockSlots = (ids: readonly MealSlotId[]) =>
    ids.length === 0
      ? Effect.void
      : sql`SELECT id FROM meal_slots WHERE id IN (SELECT s.id FROM ${ownSlots(ids)}) ORDER BY id FOR UPDATE`

  /** Puts what a dish made into the Pantry and gives its meals their state and their share. */
  const putAway = Effect.fnUntraced(function* (done: DishFinish) {
    const stored: { readonly pantryItemId: PantryItemId; readonly place: PrepPlace }[] = []
    const holds = new Map<MealSlotId, readonly Reservation[]>()
    for (const food of done.foods) {
      const { changed } = yield* pantry.apply([food.add])
      const [pantryItemId] = changed.flatMap((item) => (item._tag === "Added" ? [item.after.id] : []))
      if (pantryItemId === undefined) {
        // Food made at home is always an item of its own.
        yield* Effect.die(new Error("Food of a MealPrep did not become an item of its own"))
        continue
      }
      stored.push({ pantryItemId, place: food.place })
      for (const { amount, slotId } of food.holds) {
        holds.set(slotId, [...(holds.get(slotId) ?? []), { pantryItemId, amount }])
      }
    }
    for (const { slotId, state } of done.ready) {
      // The slots are locked and were read live.
      yield* Effect.catchTags(readySlot(slotId, state, holds.get(slotId) ?? []), {
        NotFound: Effect.die,
        RevisionConflict: Effect.die
      })
    }
    return stored
  })

  const finish = Effect.fn("MealPrepRepository.finish")((id: MealPrepId, request: FinishDishes) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const prep = yield* lockPrep(id)
          yield* checkRevision(prep, request.revisionId)
          const now = yield* DateTime.now
          const cookedOn = request.cookedOn ?? todayAt(now)
          if (cookedOn > todayAt(now)) {
            yield* Effect.fail(new CookedInFuture())
          }
          if (request.dishes.some(({ dish }) => prep.content.dishes[dish] === undefined)) {
            yield* Effect.fail(new MealPrepPartNotFound({ part: "dish" }))
          }
          const fresh = new Map(
            request.dishes
              .filter(({ dish }) => !prep.finished.some((entry) => entry.dish === dish))
              .map(
                ({ dish, places }) => [dish, new Map((places ?? []).map(({ food, place }) => [food, place]))] as const
              )
          )
          if (Option.isSome(prep.archivedAt)) {
            if (fresh.size > 0) {
              yield* Effect.fail(new MealPrepArchived())
            }
            return { ...(yield* Effect.orDie(current(id))), leftOut: [] }
          }
          const dishes = prep.content.dishes
            .map((dish, index) => ({ dish, index }))
            .filter(({ index }) => fresh.has(index))
          const slotIds = dishes.flatMap(({ dish }) => mealsOfDish(dish))
          yield* lockPlans(slotIds)
          const recipes = yield* liveRecipes(dishes.flatMap(({ dish }) => Option.toArray(dish.recipeId)))
          yield* lockSlots(slotIds)
          const meals = yield* plannedMeals(slotIds)
          if (fresh.size > 0) {
            yield* lockPantry
          }
          // Food keeps no link to a Recipe that was deleted since.
          const linked = {
            covers: prep.covers,
            content: {
              ...prep.content,
              dishes: prep.content.dishes.map((dish) => ({
                ...dish,
                recipeId: Option.filter(dish.recipeId, (recipeId) => recipes.has(recipeId))
              }))
            }
          }
          const context = yield* ChangeContext
          const origin = mixedOrigin(context.origin, prep.origin)
          const finished: FinishedDish[] = [...prep.finished]
          const leftOut: LeftOutMeal[] = []
          for (const [dish, places] of fresh) {
            const done = yield* Effect.fromResult(finishDish(linked, dish, cookedOn, places, meals, origin))
            const stored = yield* Effect.provideService(putAway(done), ChangeContext, { ...context, origin })
            finished.push({ dish, cookedOn, stored })
            leftOut.push(...done.leftOut.map((meal) => ({ dish, ...meal })))
          }
          const over = request.end || (fresh.size > 0 && allFinished(prep.content, finished))
          if (fresh.size > 0) {
            yield* writeProgress(id, passFinished(prep.content.steps, prep.progress, finished, [...fresh.keys()]))
          }
          if (fresh.size > 0 || over) {
            yield* save(prep, { ...stateOf(prep), finished, archivedAt: over ? Option.some(now) : Option.none() })
          }
          return { ...(yield* Effect.orDie(current(id))), leftOut }
        })
      )
    )
  )

  const end = Effect.fn("MealPrepRepository.end")((id: MealPrepId) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const prep = yield* lockPrep(id)
          if (Option.isNone(prep.archivedAt)) {
            yield* save(prep, { ...stateOf(prep), archivedAt: Option.some(yield* DateTime.now) })
          }
          return yield* Effect.orDie(current(id))
        })
      )
    )
  )

  const remove = Effect.fn("MealPrepRepository.remove")((id: MealPrepId, expected: AggregateVersion) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          yield* removeRow(prepSql, id, expected)
          // The progress keeps its timers for Undo; none of them rings for a MealPrep that is gone.
          yield* sql`UPDATE meal_prep_timers SET told_at = now() WHERE meal_prep_id = ${id} AND told_at IS NULL`
        })
      )
    )
  )

  /** Makes a MealPrep active again, if it was archived. */
  const reopen = Effect.fnUntraced(function* (id: MealPrepId) {
    yield* lockMealPreps
    const prep = yield* lockPrep(id)
    if (Option.isSome(prep.archivedAt)) {
      const elsewhere = yield* coveredElsewhere(Option.some(id))
      const problems = prep.content.dishes.flatMap((dish, index) =>
        prep.finished.some((entry) => entry.dish === index)
          ? []
          : mealsOfDish(dish).flatMap((slotId) => {
              const mealPrepId = elsewhere.get(slotId)
              return mealPrepId === undefined
                ? []
                : [MealPrepProblem.cases.MealInOtherPrep.make({ dish: index, slotId, mealPrepId })]
            })
      )
      if (problems.length > 0) {
        yield* Effect.fail(new MealPrepInvalid({ problems }))
      }
      yield* save(prep, { ...stateOf(prep), archivedAt: Option.none() })
    }
  })

  const resume = Effect.fn("MealPrepRepository.resume")((id: MealPrepId) =>
    run(sql.withTransaction(Effect.andThen(reopen(id), Effect.orDie(current(id)))))
  )

  const startOver = Effect.fn("MealPrepRepository.startOver")((id: MealPrepId) =>
    run(
      sql.withTransaction(
        reopen(id).pipe(Effect.andThen(writeProgress(id, noProgress)), Effect.andThen(Effect.orDie(current(id))))
      )
    )
  )

  return MealPrepRepository.of({ create, get, active, find, change, progress, finish, end, resume, startOver, remove })
})

/** Steps and dishes are named by position, which only means something in the revision they are of. */
const checkRevision = (prep: MealPrep, revisionId: MealPrepRevisionId) =>
  prep.revisionId === revisionId
    ? Effect.void
    : Effect.fail(new RevisionConflict({ kind: "MealPrep", current: prep.version }))

export const MealPrepRepositoryLive = Layer.effect(MealPrepRepository, makeMealPrepRepository)
