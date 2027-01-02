import type { PrepWithMeals } from "@refood/db"
import {
  type AggregateVersion,
  type FinishDishes,
  type IsoDate,
  type MealPrepId,
  MealPrepNotFound,
  type MealPrepRevisionId,
  type MealPrepStatus,
  type PrepEvent,
  summarizeMealPrep,
  todayAt,
  viewMealPrep
} from "@refood/domain"
import { DateTime, Effect } from "effect"
import { PlanningStore } from "./PlanningStore.ts"

// The calls on MealPreps that `apps/api` serves. As in `Planning.ts`, a write needs the ambient
// `ChangeContext`, which `recorded` gives it.

/** The most archived MealPreps one list shows. */
const archiveLimit = 100

const view = ({ meals, prep }: PrepWithMeals) =>
  Effect.map(DateTime.now, (now) => viewMealPrep(prep, meals, todayAt(now)))

const gone = () => Effect.fail(new MealPrepNotFound())

export const listMealPreps = Effect.fn("MealPreps.list")(function* (status: MealPrepStatus) {
  const { preps } = yield* PlanningStore
  const found = yield* status === "active"
    ? preps.active
    : preps.find({ archived: true, words: [], limit: archiveLimit })
  return found.map(({ meals, prep }) => summarizeMealPrep(prep, meals))
})

export const readMealPrep = Effect.fn("MealPreps.read")(function* (id: MealPrepId) {
  const { preps } = yield* PlanningStore
  return yield* Effect.flatMap(preps.get(id), view).pipe(Effect.catchTag("NotFound", gone))
})

export const recordPrepEvent = Effect.fn("MealPreps.recordEvent")(function* (
  id: MealPrepId,
  revisionId: MealPrepRevisionId,
  event: PrepEvent
) {
  const { preps } = yield* PlanningStore
  return yield* preps.progress(id, revisionId, event).pipe(
    Effect.map(({ progress }) => progress),
    Effect.catchTag("NotFound", gone)
  )
})

export const finishDishes = Effect.fn("MealPreps.finish")(function* (id: MealPrepId, request: FinishDishes) {
  const { preps } = yield* PlanningStore
  const { leftOut, ...done } = yield* preps.finish(id, request).pipe(
    Effect.catchTags({
      NotFound: gone,
      // Every food becomes an item of its own, in its own unit, linked to a Recipe read just before.
      PantryItemNotFound: Effect.die,
      PantryUnitNotConvertible: Effect.die,
      PantryUnitMismatch: Effect.die,
      PantryAmountTooLarge: Effect.die,
      PantryRecipeNotFound: Effect.die
    })
  )
  return { view: yield* view(done), leftOut }
})

export const moveMealPrep = Effect.fn("MealPreps.move")(function* (
  id: MealPrepId,
  version: AggregateVersion,
  cookOn: IsoDate
) {
  const { preps } = yield* PlanningStore
  return yield* Effect.flatMap(preps.change(id, version, { cookOn }), view).pipe(
    // Only the day changes, so nothing written is checked.
    Effect.catchTags({ NotFound: gone, MealPrepInvalid: Effect.die })
  )
})

export const endMealPrep = Effect.fn("MealPreps.end")(function* (id: MealPrepId) {
  const { preps } = yield* PlanningStore
  return yield* Effect.flatMap(preps.end(id), view).pipe(Effect.catchTag("NotFound", gone))
})

export const resumeMealPrep = Effect.fn("MealPreps.resume")(function* (id: MealPrepId) {
  const { preps } = yield* PlanningStore
  return yield* Effect.flatMap(preps.resume(id), view).pipe(Effect.catchTag("NotFound", gone))
})

export const deleteMealPrep = Effect.fn("MealPreps.delete")(function* (id: MealPrepId, version: AggregateVersion) {
  const { preps } = yield* PlanningStore
  return yield* preps.remove(id, version).pipe(Effect.catchTag("NotFound", gone))
})

export const startMealPrepOver = Effect.fn("MealPreps.startOver")(function* (id: MealPrepId) {
  const { preps } = yield* PlanningStore
  return yield* Effect.flatMap(preps.startOver(id), view).pipe(Effect.catchTag("NotFound", gone))
})
