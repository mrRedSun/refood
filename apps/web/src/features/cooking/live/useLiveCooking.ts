import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { cookPage } from "../cookPage.ts"
import { useCooked } from "../Kitchen.tsx"
import type { LiveCooking } from "./liveCooking.ts"

/** What is being cooked, for the pill. Today that is the Recipe cooked on this device. */
export const useLiveCooking = (): Option.Option<LiveCooking> => {
  const cooking = useCooked()
  const navigate = useNavigate()
  return Option.map(cooking, ({ dish, session }) => ({
    title: dish.title,
    locale: dish.locale,
    step: session.step,
    stepCount: session.stepCount,
    timers: Object.values(session.timers).map(({ id, step, state }) => ({
      key: id,
      step,
      state,
      cue: dish.cues[step] ?? ""
    })),
    open: () => {
      void navigate(cookPage(dish))
    }
  }))
}
