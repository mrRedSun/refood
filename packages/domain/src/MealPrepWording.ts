import type { MealPrepContent } from "./MealPrep.ts"

// How the steps of a MealPrep are worded. Steps of other dishes come between those of one dish, so a
// step must be followed without remembering the one before it.

/** A food's name as it can be found in a sentence: whole, or without a short ending it is declined by. */
const stemOf = (name: string): string => {
  const lower = name.trim().toLocaleLowerCase()
  return lower.length >= 6 ? lower.slice(0, -2) : lower
}

/**
 * The steps whose `doneWhen` names a food that the step itself does not, by position with those
 * foods. Such a sign speaks of food in a pot the step leaves unnamed. The foods are those that any
 * step of the MealPrep uses.
 */
export const strayDoneWhen = (
  content: Pick<MealPrepContent, "steps">
): readonly { readonly step: number; readonly foods: readonly string[] }[] => {
  const foods = [...new Set(content.steps.flatMap((step) => (step.uses ?? []).map((use) => use.food.trim())))]
  return content.steps.flatMap((step, index) => {
    if (step.doneWhen === undefined) return []
    const sign = step.doneWhen.toLocaleLowerCase()
    const said = [step.title, ...step.actions.map((action) => action.text), ...(step.uses ?? []).map((use) => use.food)]
      .join(" ")
      .toLocaleLowerCase()
    const stray = foods.filter((food) => {
      const stem = stemOf(food)
      return stem !== "" && sign.includes(stem) && !said.includes(stem)
    })
    return stray.length === 0 ? [] : [{ step: index, foods: stray }]
  })
}
