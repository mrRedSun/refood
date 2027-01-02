import {
  AggregateVersion,
  checkReservations,
  Eaters,
  everyone,
  type Hold,
  type HouseholdId,
  MealSlot,
  MealSlotId,
  MealState,
  type MealStateInput,
  MemberId,
  IsoDate,
  mixedOrigin,
  type PantryRefusal,
  putBack,
  RecipeContent,
  type RecipeOrigin,
  type Reservation,
  type ReservationInput,
  type ReservationRefusal,
  Reservations,
  MondayDate,
  RecipeId,
  RecipeRevisionId,
  RevisionConflict,
  takenBy,
  uncooked,
  UnknownIngredient,
  WeeklyPlan,
  WeeklyPlanId,
  withReserved
} from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { type AggregateSql, recordCreate, removeRow, restoreRow, updateState } from "./Aggregates.ts"
import { AlreadyExists, NotFound } from "./Errors.ts"
import { lockPantry, makePantryRepository, revivePantryItem } from "./Pantry.ts"
import { ChangeContext, HouseholdScope } from "./Scope.ts"

type Db = SqlClient.SqlClient | HouseholdScope

/** What a WeeklyPlan's checkpoint entries store. Its slots are aggregates of their own. */
const PlanState = Schema.Struct({ weekStart: MondayDate })
type PlanState = typeof PlanState.Type

/**
 * What a MealSlot's checkpoint entries store. One stored before slots had Eaters is for everyone,
 * and one stored before slots had a state is uncooked, not eaten and holds nothing.
 */
export const SlotState = Schema.Struct({
  weeklyPlanId: WeeklyPlanId,
  day: MealSlot.fields.day,
  meal: MealSlot.fields.meal,
  recipeId: MealSlot.fields.recipeId,
  servings: MealSlot.fields.servings,
  eatenBy: Eaters.pipe(Schema.withDecodingDefaultKey(Effect.succeed(everyone))),
  state: MealState.pipe(Schema.withDecodingDefaultKey(Effect.succeed({ _tag: "Uncooked" as const }))),
  eaten: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  reserved: Reservations.pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))
})
export type SlotState = typeof SlotState.Type

/** The `eaten_by` column: null for everyone, else a Postgres array literal of the Members' ids. */
const eatersColumn = (eaters: Eaters): string | null =>
  eaters._tag === "Everyone" ? null : `{${eaters.memberIds.join(",")}}`

const eatersOf = (column: readonly string[] | null): Eaters =>
  column === null ? everyone : Eaters.cases.Members.make({ memberIds: column.map((id) => MemberId.make(id)) })

/** The `state` column: null for an uncooked slot. */
const stateColumn = (state: MealState): string | null =>
  state._tag === "Uncooked" ? null : JSON.stringify(Schema.encodeSync(MealState)(state))

const reservedColumn = (reserved: typeof Reservations.Type): string =>
  JSON.stringify(Schema.encodeSync(Reservations)(reserved))

const lockedRow = (row: { version: number; deleted: boolean } | undefined) =>
  Option.map(Option.fromNullishOr(row), (value) => ({
    version: AggregateVersion.make(value.version),
    deleted: value.deleted
  }))

const planSql: AggregateSql<PlanState, Db> = {
  kind: "WeeklyPlan",
  state: PlanState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT version, deleted_at IS NOT NULL AS deleted FROM weekly_plans
      WHERE id = ${id} AND household_id = ${scope.householdId}
      FOR UPDATE
    `
    return lockedRow(rows[0])
  }),
  read: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ week_start: string }>`
      SELECT to_char(week_start, 'YYYY-MM-DD') AS week_start FROM weekly_plans
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({ weekStart: row.week_start }))
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    yield* sql`
      UPDATE weekly_plans SET week_start = ${state.weekStart}::date, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(deleted_at, now()) ELSE NULL END
      WHERE id = ${id} AND household_id = ${scope.householdId}
    `
  })
}

const slotSql: AggregateSql<SlotState, Db> = {
  kind: "MealSlot",
  state: SlotState,
  lock: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{ version: number; deleted: boolean }>`
      SELECT s.version, s.deleted_at IS NOT NULL AS deleted
      FROM meal_slots s JOIN weekly_plans p ON p.id = s.weekly_plan_id
      WHERE s.id = ${id} AND p.household_id = ${scope.householdId}
      FOR UPDATE OF s
    `
    return lockedRow(rows[0])
  }),
  read: Effect.fnUntraced(function* (id) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    const rows = yield* sql<{
      weekly_plan_id: string
      day: number
      meal: string
      recipe_id: string | null
      servings: number
      eaten_by: readonly string[] | null
      state: unknown
      eaten: boolean
      reserved: unknown
    }>`
      SELECT s.weekly_plan_id, s.day, s.meal, s.recipe_id, s.servings, s.eaten_by::text[] AS eaten_by,
        s.state, s.eaten, s.reserved
      FROM meal_slots s JOIN weekly_plans p ON p.id = s.weekly_plan_id
      WHERE s.id = ${id} AND p.household_id = ${scope.householdId}
    `
    return Option.map(Option.fromNullishOr(rows[0]), (row) => ({
      weeklyPlanId: row.weekly_plan_id,
      day: row.day,
      meal: row.meal,
      recipeId: row.recipe_id,
      servings: row.servings,
      eatenBy: eatersOf(row.eaten_by),
      state: row.state ?? { _tag: "Uncooked" },
      eaten: row.eaten,
      reserved: row.reserved
    }))
  }),
  write: Effect.fnUntraced(function* (id, state, version, deleted) {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    yield* sql`
      UPDATE meal_slots s SET day = ${state.day}, meal = ${state.meal},
        recipe_id = ${Option.getOrNull(state.recipeId)}, servings = ${state.servings},
        eaten_by = ${eatersColumn(state.eatenBy)}::uuid[], state = ${stateColumn(state.state)}::jsonb,
        eaten = ${state.eaten}, reserved = ${reservedColumn(state.reserved)}::jsonb, version = ${version},
        deleted_at = CASE WHEN ${deleted} THEN coalesce(s.deleted_at, now()) ELSE NULL END
      FROM weekly_plans p
      WHERE s.id = ${id} AND p.id = s.weekly_plan_id AND p.household_id = ${scope.householdId}
    `
  })
}

/** Undo's restore step for a WeeklyPlan. */
export const restoreWeeklyPlan = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(planSql, id, before, basedOn)

/** Undo's restore step for a MealSlot. */
export const restoreMealSlot = (id: string, before: Option.Option<unknown>, basedOn: AggregateVersion) =>
  restoreRow(slotSql, id, before, basedOn)

/**
 * Gives a meal the state its food was brought to, and sets `added` aside for it. Runs inside the
 * caller's transaction, which already holds the slot's lock.
 */
export const readySlot = Effect.fnUntraced(function* (id: MealSlotId, state: MealState, added: readonly Reservation[]) {
  const locked = yield* slotSql.lock(id)
  const row = yield* slotSql.read(id)
  const { version } = yield* Effect.orDie(Effect.fromOption(locked, () => new Error("A locked MealSlot is missing")))
  const current = yield* Schema.decodeUnknownEffect(SlotState)(Option.getOrNull(row))
  yield* updateState(slotSql, id, version, { ...current, state, reserved: withReserved(current.reserved, added) })
})

/** What a caller sets on a MealSlot. */
export interface SlotInput {
  readonly day: number
  readonly meal: MealSlot["meal"]
  readonly recipeId: Option.Option<RecipeId>
  readonly servings: number
  /** Everyone when left out. */
  readonly eatenBy?: Eaters | undefined
}

/** What a caller says of how far a slot's meal has come; a part left out stays as it was. */
export interface SlotProgress {
  readonly state?: MealStateInput | undefined
  /** Eating takes the reserved food out of the Pantry; saying it was not eaten puts it back. */
  readonly eaten?: boolean | undefined
  readonly reserved?: readonly ReservationInput[] | undefined
}

export type ProgressRefusal = NotFound | RevisionConflict | UnknownIngredient | ReservationRefusal | PantryRefusal

/** The reservations of every meal not yet eaten, in a Household's live plans. */
export const readHolds = Effect.fnUntraced(function* (householdId: HouseholdId) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ id: string; date: string; reserved: unknown }>`
    SELECT s.id, to_char(p.week_start + s.day, 'YYYY-MM-DD') AS date, s.reserved FROM meal_slots s JOIN weekly_plans p ON p.id = s.weekly_plan_id
    WHERE p.household_id = ${householdId} AND p.deleted_at IS NULL AND s.deleted_at IS NULL
      AND NOT s.eaten AND s.reserved <> '[]'
    ORDER BY p.week_start, s.day, s.id
  `
  const slots = yield* Effect.forEach(rows, (row) =>
    Effect.map(Schema.decodeUnknownEffect(Reservations)(row.reserved), (reserved) =>
      reserved.map((reservation): Hold => ({
        ...reservation,
        slotId: MealSlotId.make(row.id),
        date: IsoDate.make(row.date)
      }))
    )
  )
  return slots.flat()
})

/** A WeeklyPlan with its live MealSlots, by day and then by meal. */
export interface PlanWithSlots {
  readonly plan: WeeklyPlan
  readonly slots: readonly MealSlot[]
}

/**
 * The Household's WeeklyPlans and their MealSlots. A Household has at most one live plan per week.
 * A slot may name only a live Recipe and live Members of the same Household, and hold only food of
 * that Household's Pantry. A slot given another Recipe starts over: uncooked, not eaten, holding
 * nothing.
 */
export class PlanRepository extends Context.Service<
  PlanRepository,
  {
    readonly forWeek: (weekStart: IsoDate) => Effect.Effect<Option.Option<PlanWithSlots>>
    readonly create: (weekStart: IsoDate) => Effect.Effect<WeeklyPlan, AlreadyExists, ChangeContext>
    /** Deletes the plan as a tombstone; its slots stay with it, so undo brings them back too. */
    readonly remove: (
      id: WeeklyPlanId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
    readonly addSlot: (planId: WeeklyPlanId, slot: SlotInput) => Effect.Effect<MealSlot, NotFound, ChangeContext>
    readonly updateSlot: (
      id: MealSlotId,
      expected: AggregateVersion,
      slot: SlotInput
    ) => Effect.Effect<MealSlot, NotFound | RevisionConflict, ChangeContext>
    readonly removeSlot: (
      id: MealSlotId,
      expected: AggregateVersion
    ) => Effect.Effect<void, NotFound | RevisionConflict, ChangeContext>
    /** Changes a slot's state, whether it was eaten and what it holds, with the Pantry, all or nothing. */
    readonly setProgress: (
      id: MealSlotId,
      expected: AggregateVersion,
      progress: SlotProgress
    ) => Effect.Effect<MealSlot, ProgressRefusal, ChangeContext>
    /** What the meals not yet eaten hold of the Pantry. */
    readonly holds: Effect.Effect<readonly Hold[]>
  }
>()("@refood/db/PlanRepository") {}

const decodePlan = Schema.decodeUnknownEffect(WeeklyPlan)
const decodeSlots = Schema.decodeUnknownEffect(Schema.Array(MealSlot))

const sameRecipe = (left: Option.Option<RecipeId>, right: Option.Option<RecipeId>): boolean =>
  Option.getOrNull(left) === Option.getOrNull(right)

/** A `PlanRepository` for the `HouseholdScope` in context, which it captures. */
export const makePlanRepository = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const scope = yield* HouseholdScope

  const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
      Effect.provideService(HouseholdScope, scope),
      Effect.provideService(SqlClient.SqlClient, sql)
    )

  const pantry = yield* makePantryRepository

  const planColumns = sql`id, household_id AS "householdId", to_char(week_start, 'YYYY-MM-DD') AS "weekStart", version`
  const slotColumns = sql`s.id, s.weekly_plan_id AS "weeklyPlanId", s.day, s.meal, s.recipe_id AS "recipeId", s.servings,
    CASE WHEN s.eaten_by IS NULL THEN jsonb_build_object('_tag', 'Everyone')
      ELSE jsonb_build_object('_tag', 'Members', 'memberIds', to_jsonb(s.eaten_by::text[])) END AS "eatenBy",
    coalesce(s.state, '{"_tag": "Uncooked"}'::jsonb) AS state, s.eaten, s.reserved, s.version`

  const readSlots = (planId: string) =>
    Effect.flatMap(
      sql`
          SELECT ${slotColumns} FROM meal_slots s
          WHERE s.weekly_plan_id = ${planId} AND s.deleted_at IS NULL
          ORDER BY s.day, array_position(ARRAY['breakfast', 'lunch', 'dinner', 'snack'], s.meal), s.id
        `,
      decodeSlots
    )

  const readSlot = (id: string) =>
    Effect.gen(function* () {
      const rows = yield* sql`
          SELECT ${slotColumns} FROM meal_slots s JOIN weekly_plans p ON p.id = s.weekly_plan_id
          WHERE s.id = ${id} AND p.household_id = ${scope.householdId} AND s.deleted_at IS NULL
        `
      const [slot] = yield* decodeSlots(rows)
      return yield* Effect.fromOption(Option.fromNullishOr(slot), () => new NotFound({ kind: "MealSlot" }))
    })

  /**
   * Checks that a slot's plan and Recipe are live and in the caller's Household. `FOR SHARE`
   * holds both until the write commits, so a concurrent delete can't slip in between.
   */
  const checkReferences = Effect.fnUntraced(function* (
    planId: string,
    recipeId: Option.Option<RecipeId>,
    eaters: Eaters = everyone
  ) {
    const plans = yield* sql`
        SELECT 1 FROM weekly_plans WHERE id = ${planId} AND household_id = ${scope.householdId} AND deleted_at IS NULL
        FOR SHARE
      `
    if (plans.length === 0) {
      yield* Effect.fail(new NotFound({ kind: "WeeklyPlan" }))
    }
    if (Option.isSome(recipeId)) {
      const recipes = yield* sql`
          SELECT 1 FROM recipes
          WHERE id = ${recipeId.value} AND household_id = ${scope.householdId} AND deleted_at IS NULL
          FOR SHARE
        `
      if (recipes.length === 0) {
        yield* Effect.fail(new NotFound({ kind: "Recipe" }))
      }
    }
    if (eaters._tag === "Members") {
      const members = yield* sql`
          SELECT 1 FROM members
          WHERE id = ANY(${eatersColumn(eaters)}::uuid[]) AND household_id = ${scope.householdId} AND left_at IS NULL
          FOR SHARE
        `
      if (members.length !== eaters.memberIds.length) {
        yield* Effect.fail(new NotFound({ kind: "Member" }))
      }
    }
  })

  const forWeek = Effect.fn("PlanRepository.forWeek")((weekStart: IsoDate) =>
    run(
      Effect.gen(function* () {
        const rows = yield* sql`
            SELECT ${planColumns} FROM weekly_plans
            WHERE household_id = ${scope.householdId} AND week_start = ${weekStart}::date AND deleted_at IS NULL
          `
        const row = rows[0]
        if (row === undefined) {
          return Option.none()
        }
        const plan = yield* decodePlan(row)
        return Option.some({ plan, slots: yield* readSlots(plan.id) })
      })
    )
  )

  const create = Effect.fn("PlanRepository.create")((weekStart: IsoDate) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          // The API decodes a week with MondayDate; another date here is a caller's bug.
          const state = yield* Schema.decodeUnknownEffect(PlanState)({ weekStart })
          const rows = yield* sql`
              INSERT INTO weekly_plans (id, household_id, week_start, version)
              VALUES (gen_random_uuid(), ${scope.householdId}, ${weekStart}::date, 0)
              ON CONFLICT (household_id, week_start) WHERE deleted_at IS NULL DO NOTHING
              RETURNING ${planColumns}
            `
          const row = yield* Effect.fromOption(
            Option.fromNullishOr(rows[0]),
            () => new AlreadyExists({ kind: "WeeklyPlan" })
          )
          const plan = yield* decodePlan(row)
          yield* recordCreate(planSql, plan.id, state)
          return plan
        })
      )
    )
  )

  const remove = Effect.fn("PlanRepository.remove")((id: WeeklyPlanId, expected: AggregateVersion) =>
    run(sql.withTransaction(removeRow(planSql, id, expected)))
  )

  const addSlot = Effect.fn("PlanRepository.addSlot")((planId: WeeklyPlanId, input: SlotInput) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const state = yield* Schema.decodeUnknownEffect(SlotState)({
            weeklyPlanId: planId,
            day: input.day,
            meal: input.meal,
            recipeId: Option.getOrNull(input.recipeId),
            servings: input.servings,
            eatenBy: Schema.encodeSync(Eaters)(input.eatenBy ?? everyone)
          })
          yield* checkReferences(planId, state.recipeId, state.eatenBy)
          const rows = yield* sql<{ id: string }>`
              INSERT INTO meal_slots (id, weekly_plan_id, day, meal, recipe_id, servings, eaten_by, version)
              VALUES (
                gen_random_uuid(), ${planId}, ${state.day}, ${state.meal},
                ${Option.getOrNull(state.recipeId)}, ${state.servings}, ${eatersColumn(state.eatenBy)}::uuid[], 0
              )
              RETURNING id
            `
          const id = MealSlotId.make(rows[0]?.id ?? "")
          yield* recordCreate(slotSql, id, state)
          return yield* Effect.orDie(readSlot(id))
        })
      )
    )
  )

  const updateSlot = Effect.fn("PlanRepository.updateSlot")(
    (id: MealSlotId, expected: AggregateVersion, input: SlotInput) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            const current = yield* readSlot(id)
            const state = yield* Schema.decodeUnknownEffect(SlotState)({
              weeklyPlanId: current.weeklyPlanId,
              day: input.day,
              meal: input.meal,
              recipeId: Option.getOrNull(input.recipeId),
              servings: input.servings,
              eatenBy: Schema.encodeSync(Eaters)(input.eatenBy ?? current.eatenBy),
              // Another dish starts over, which releases what the slot held.
              ...(sameRecipe(current.recipeId, input.recipeId)
                ? {
                    state: Schema.encodeSync(MealState)(current.state),
                    eaten: current.eaten,
                    reserved: Schema.encodeSync(Reservations)(current.reserved)
                  }
                : {})
            })
            yield* checkReferences(current.weeklyPlanId, state.recipeId, state.eatenBy)
            yield* updateState(slotSql, id, expected, state)
            return yield* Effect.orDie(readSlot(id))
          })
        )
      )
  )

  // Like updateSlot, a slot of a deleted plan is refused; undoing the plan's delete brings it back.
  const removeSlot = Effect.fn("PlanRepository.removeSlot")((id: MealSlotId, expected: AggregateVersion) =>
    run(
      sql.withTransaction(
        Effect.gen(function* () {
          const current = yield* readSlot(id)
          yield* checkReferences(current.weeklyPlanId, Option.none())
          yield* removeRow(slotSql, id, expected)
        })
      )
    )
  )

  /** A state as it is kept: with who wrote its words, and the revision finishing steps are for. */
  const stamped = Effect.fnUntraced(function* (
    input: MealStateInput,
    recipeId: Option.Option<RecipeId>,
    writer: RecipeOrigin
  ) {
    switch (input._tag) {
      case "Uncooked":
        return uncooked
      case "Cooked":
        return MealState.cases.Cooked.make({ reheat: input.reheat, origin: mixedOrigin(writer) })
      case "Prepped": {
        // Finishing steps say what is left of a Recipe, so there must be one.
        const rows = Option.isNone(recipeId)
          ? []
          : yield* sql<{ revision_id: string; content: unknown }>`
              SELECT v.id AS revision_id, v.content
              FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
              WHERE r.id = ${recipeId.value} AND r.household_id = ${scope.householdId} AND r.deleted_at IS NULL
              FOR SHARE OF r
            `
        const row = yield* Effect.fromOption(Option.fromNullishOr(rows[0]), () => new NotFound({ kind: "Recipe" }))
        const { ingredients } = yield* Schema.decodeUnknownEffect(RecipeContent)(row.content)
        const unknown = input.steps
          .flatMap((step) => step.uses ?? [])
          .find((use) => use.ingredient >= ingredients.length)
        if (unknown !== undefined) {
          yield* Effect.fail(new UnknownIngredient({ ingredient: unknown.ingredient, ingredients: ingredients.length }))
        }
        return MealState.cases.Prepped.make({
          steps: input.steps,
          revisionId: RecipeRevisionId.make(row.revision_id),
          origin: writer
        })
      }
    }
  })

  /** Applies changes the caller made of items read under the Pantry's lock. */
  const changePantry = (changes: Parameters<typeof pantry.apply>[0]) =>
    changes.length === 0 ? Effect.void : Effect.asVoid(pantry.apply(changes))

  const setProgress = Effect.fn("PlanRepository.setProgress")(
    (id: MealSlotId, expected: AggregateVersion, progress: SlotProgress) =>
      run(
        sql.withTransaction(
          Effect.gen(function* () {
            // The slot is locked before the Pantry, the order undo takes them in.
            yield* slotSql.lock(id)
            const current = yield* readSlot(id)
            yield* checkReferences(current.weeklyPlanId, Option.none())
            if (current.version !== expected) {
              yield* Effect.fail(new RevisionConflict({ kind: "MealSlot", current: current.version }))
            }
            const { origin } = yield* ChangeContext
            const state =
              progress.state === undefined ? current.state : yield* stamped(progress.state, current.recipeId, origin)
            const eaten = progress.eaten ?? current.eaten
            let reserved = progress.reserved === undefined ? current.reserved : []
            // What a meal took goes back before it is counted anew.
            const returns = current.eaten && (!eaten || progress.reserved !== undefined)
            const takes = eaten && (!current.eaten || progress.reserved !== undefined)
            if (returns || takes || progress.reserved !== undefined) {
              yield* lockPantry
            }
            if (returns) {
              const { changes, gone } = putBack(current.reserved, yield* pantry.list)
              yield* changePantry(changes)
              yield* Effect.forEach(gone, (food) => revivePantryItem(food.pantryItemId, food.amount), {
                concurrency: 1,
                discard: true
              })
            }
            if (progress.reserved !== undefined) {
              const others = (yield* readHolds(scope.householdId)).filter((hold) => hold.slotId !== id)
              reserved = yield* Effect.fromResult(checkReservations(progress.reserved, yield* pantry.list, others))
            }
            if (takes) {
              const { took, changes } = takenBy(reserved, yield* pantry.list)
              yield* changePantry(changes)
              reserved = took
            }
            yield* updateState(slotSql, id, expected, {
              weeklyPlanId: current.weeklyPlanId,
              day: current.day,
              meal: current.meal,
              recipeId: current.recipeId,
              servings: current.servings,
              eatenBy: current.eatenBy,
              state,
              eaten,
              reserved
            })
            return yield* Effect.orDie(readSlot(id))
          })
        )
      )
  )

  const holds = run(readHolds(scope.householdId)).pipe(Effect.withSpan("PlanRepository.holds"))

  return PlanRepository.of({ forWeek, create, remove, addSlot, updateSlot, removeSlot, setProgress, holds })
})

export const PlanRepositoryLive = Layer.effect(PlanRepository, makePlanRepository)
