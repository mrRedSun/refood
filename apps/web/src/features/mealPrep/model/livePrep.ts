// A MealPrep as the live pill shows it. Pure.
import type { MealPrepView } from "@refood/domain"
import { Option } from "effect"
import type { LiveCooking, LiveTimer } from "../../cooking/live/liveCooking.ts"
import type { Session } from "../../cooking/model/session.ts"
import { cookingNow, cueOf } from "./clocks.ts"

export const livePrep = (
  { mealPrep, nextStep }: MealPrepView,
  inSteps: Session["timers"],
  now: number
): Pick<LiveCooking, "title" | "step" | "stepCount" | "timers"> => {
  const { steps, title } = mealPrep.content
  const timers: readonly LiveTimer[] = [
    ...cookingNow(mealPrep, now).map(({ step, state, timer }) => ({
      key: `prep:${String(step)}`,
      step,
      state,
      cue: cueOf(timer)
    })),
    ...Object.values(inSteps).map(({ id, step, state }) => ({
      key: `prep:${id}`,
      step,
      state,
      cue: steps[step]?.title ?? ""
    }))
  ]
  return { title, step: Option.getOrElse(nextStep, () => steps.length - 1), stepCount: steps.length, timers }
}
