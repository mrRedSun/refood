// A MealPrep as the api keeps it, in memory: what one screen does is there for the next.
import {
  AgentCheckpointId,
  type FinishDishes,
  type LeftOutMeal,
  type MealPrep,
  type PrepEvent,
  withPrepEvent
} from "@refood/domain"
import { DateTime, Effect, Option, Result } from "effect"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { prepSummary, prepView } from "./mealPrepFixtures.ts"
import { planIds } from "./planFixtures.ts"

const checkpointId = AgentCheckpointId.make(planIds.checkpoint)

export const prepServer = (
  rest: Partial<MealPrep> = {},
  { leftOut = [] }: { readonly leftOut?: readonly LeftOutMeal[] } = {}
) => {
  const state: { prep: Partial<MealPrep>; readonly events: PrepEvent[]; readonly finished: FinishDishes[] } = {
    prep: rest,
    events: [],
    finished: []
  }
  const change = (next: Partial<MealPrep>) => {
    state.prep = { ...state.prep, ...next }
    return { checkpointId, view: prepView(state.prep) }
  }
  const now = () => DateTime.makeUnsafe(Date.now())
  const api: Partial<WebApiShape> = {
    mealPreps: (status) =>
      Effect.sync(() => {
        const summary = prepSummary(state.prep)
        return Option.isSome(summary.archivedAt) === (status === "archived") ? [summary] : []
      }),
    mealPrep: () => Effect.sync(() => prepView(state.prep)),
    addPrepEvent: (_, __, event) =>
      Effect.sync(() => {
        state.events.push(event)
        const { mealPrep } = prepView(state.prep)
        const progress = Result.getOrThrow(withPrepEvent(mealPrep.content.steps, mealPrep.progress, event, now()))
        change({ progress })
        return progress
      }),
    finishDishes: (_, dishes) =>
      Effect.sync(() => {
        state.finished.push(dishes)
        const { cookOn, finished } = prepView(state.prep).mealPrep
        return {
          ...change({
            finished: [...finished, ...dishes.dishes.map(({ dish }) => ({ dish, cookedOn: cookOn, stored: [] }))],
            archivedAt: Option.some(now())
          }),
          leftOut
        }
      }),
    moveMealPrep: (_, __, cookOn) => Effect.sync(() => change({ cookOn })),
    resumeMealPrep: () => Effect.sync(() => change({ archivedAt: Option.none() })),
    startMealPrepOver: () =>
      Effect.sync(() => change({ archivedAt: Option.none(), progress: { done: [], timers: [] } }))
  }
  return { api, state }
}
