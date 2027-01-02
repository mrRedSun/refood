// The timers of a MealPrep, as the server announces them with the app closed. Pure.
import type { MealPrep } from "@refood/domain"
import { timerId, type Session } from "../../cooking/model/session.ts"
import { heldWhile, type Place } from "../../timerReports/model/places.ts"
import { timerOf } from "./clocks.ts"

/** The timers inside a step, which only this device knows. */
export const heldInSteps = ({ content, id }: Pick<MealPrep, "content" | "id">, timers: Session["timers"]): Place => ({
  _tag: "Own",
  rings: true,
  timers: Object.values(timers).flatMap((timer) => {
    const step = content.steps[timer.step]
    const action = step?.actions.find((_, index) => timer.id === timerId(timer.step, index))
    const names = (step?.dishes ?? []).flatMap((dish) => content.dishes[dish]?.name ?? [])
    return heldWhile(timer.state, {
      key: `${id}:${timer.id}`,
      cue: action?.text ?? "",
      dish: names.join(", "),
      path: `/plan/meal-preps/${id}/cook`
    })
  })
})

/** The timers the server holds, which ring here as well. */
export const heldByServer = ({ id, progress }: Pick<MealPrep, "id" | "progress">): Place => ({
  _tag: "Shared",
  mealPrepId: id,
  endsAt: progress.timers.flatMap((clock) => {
    const state = timerOf(clock)
    return state._tag === "Running" ? [state.endsAt] : []
  })
})
