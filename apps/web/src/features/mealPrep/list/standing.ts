import type { MealPrepSummary } from "@refood/domain"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { standingOf } from "../model/weekBand.ts"

/** How far a MealPrep is, in one line. */
export const useStandingText = (): ((prep: MealPrepSummary) => string) => {
  const words = useI18n().t.mealPrep
  const minutes = useMinutesText()
  return (prep) => {
    const standing = standingOf(prep)
    switch (standing._tag) {
      case "Planned":
        return `${words.dishes(prep.dishes.length)}, ${minutes(prep.totalMinutes)}`
      case "Underway":
        return words.underway(standing.step, prep.steps)
      case "Cooked":
        return words.toStore
      case "Ended":
        return standing.left.length === 0 ? words.allMade : words.notCooked(standing.left.join(", "))
    }
  }
}
