import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { livePrep } from "../../mealPrep/model/livePrep.ts"
import { cookPrepPath } from "../../mealPrep/paths.ts"
import { usePrepState, useShown } from "../../mealPrep/PrepProvider.tsx"
import { cookPage } from "../cookPage.ts"
import { useCooked, useTicking } from "../Kitchen.tsx"
import { foremost, type LiveCooking } from "./liveCooking.ts"

/** What is being cooked, for the pill: a Recipe or a MealPrep, whichever asks for the cook first. */
export const useLiveCooking = (): Option.Option<LiveCooking> => {
  const cooking = useCooked()
  const prep = usePrepState()
  const followed = useShown(prep.following)
  const navigate = useNavigate()
  const { locale } = useI18n()
  const at = useTicking(Option.isSome(cooking) && Option.isSome(followed))
  const recipe = Option.map(cooking, ({ dish, session }) => ({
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
  const mealPrep = Option.map(followed, (view) => ({
    ...livePrep(view, prep.timers, at),
    locale,
    open: () => {
      void navigate({ to: cookPrepPath, params: { mealPrepId: view.mealPrep.id } })
    }
  }))
  return foremost(recipe, mealPrep, at)
}
