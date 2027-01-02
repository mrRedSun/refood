import { isFiller } from "./Foods.ts"
import type { MealPrepContent, PrepStep, PrepUse } from "./MealPrep.ts"
import { matchNames, pairedWords, pantryNameKey, wordsOf } from "./Pantry.ts"
import { baseUnit, dimensionOf, type Dimension, toBase, type Unit } from "./Quantity.ts"

// How the steps of a MealPrep are worded and measured. Steps of other dishes come between those of
// one dish, so a step must be followed without remembering the one before it.

/** A food's name as it can be found in a sentence: whole, or without a short ending it is declined by. */
const stemOf = (name: string): string => {
  const lower = name.trim().toLocaleLowerCase()
  return lower.length >= 6 ? lower.slice(0, -2) : lower
}

const headOf = (name: string): string => name.split(",")[0] ?? name

const coreWords = (name: string): readonly string[] => {
  const words = wordsOf(headOf(name))
  const stripped = words.filter((word) => !isFiller(word))
  return stripped.length > 0 ? stripped : words
}

const sameCore = (left: string, right: string): boolean => {
  const a = coreWords(left)
  const b = coreWords(right)
  if (a.length === 1 && b.length === 1) {
    return matchNames(a[0] ?? "", b[0] ?? "") === "same"
  }
  return pairedWords(a, b)
}

/**
 * Whether two MealPrep `use.food` names refer to the same food, accounting for case, spacing,
 * plural/inflected forms, preparation notes after a comma ("Onion, chopped"), and common filler
 * words ("Chopped onion"), without matching different foods ("Red onion", "Onion soup").
 */
export const samePrepFood = (left: string, right: string): boolean =>
  pantryNameKey(left) === pantryNameKey(right) ||
  matchNames(left, right) === "same" ||
  matchNames(headOf(left), headOf(right)) === "same" ||
  sameCore(left, right)

/** The matching food entry in `step`, preferring exact names before preparation-stripped ones. */
export const findPrepUse = (step: Pick<PrepStep, "uses">, food: string): PrepUse | undefined => {
  const uses = step.uses ?? []
  const key = pantryNameKey(food)
  return (
    uses.find((use) => pantryNameKey(use.food) === key) ??
    uses.find((use) => matchNames(use.food, food) === "same") ??
    uses.find((use) => samePrepFood(use.food, food))
  )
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

/** Foods that appear in more than one unit within a step or across the MealPrep. */
export const mixedFoodUnits = (
  content: Pick<MealPrepContent, "steps">
): readonly { readonly food: string; readonly units: readonly Unit[]; readonly steps: readonly number[] }[] => {
  const groups: { food: string; units: Unit[]; steps: number[] }[] = []
  content.steps.forEach((step, stepIndex) => {
    for (const use of step.uses ?? []) {
      const food = use.food.trim()
      for (const { amount } of use.dishes) {
        if (amount === undefined) continue
        let group = groups.find((entry) => samePrepFood(entry.food, food))
        if (group === undefined) {
          group = { food, units: [], steps: [] }
          groups.push(group)
        }
        if (!group.units.includes(amount.unit)) group.units.push(amount.unit)
        if (!group.steps.includes(stepIndex)) group.steps.push(stepIndex)
      }
    }
  })
  return groups.filter((group) => group.units.length > 1)
}

/** `fromStep` uses where one or more dish entries omit an explicit `amount`. */
export const missingFromStepAmounts = (
  content: Pick<MealPrepContent, "steps">
): readonly {
  readonly step: number
  readonly food: string
  readonly fromStep: number
  readonly dishes: readonly number[]
}[] =>
  content.steps.flatMap((step, stepIndex) =>
    (step.uses ?? []).flatMap((use) => {
      if (use.fromStep === undefined) return []
      const dishes = use.dishes.filter(({ amount }) => amount === undefined).map(({ dish }) => dish)
      return dishes.length === 0 ? [] : [{ step: stepIndex, food: use.food.trim(), fromStep: use.fromStep, dishes }]
    })
  )

const toThousandths = (quantity: number): number => Math.round(quantity * 1000)

/**
 * `fromStep` uses whose combined amounts drawn from an earlier step exceed what that source step
 * produced in the same dimension (mass, volume or count).
 */
export const excessFromStepAmounts = (
  content: Pick<MealPrepContent, "steps">
): readonly {
  readonly fromStep: number
  readonly food: string
  readonly unit: Unit
  readonly made: number
  readonly taken: number
  readonly steps: readonly number[]
}[] => {
  const results: {
    readonly fromStep: number
    readonly food: string
    readonly unit: Unit
    readonly made: number
    readonly taken: number
    readonly steps: readonly number[]
  }[] = []

  content.steps.forEach((sourceStep, sourceIndex) => {
    for (const sourceUse of sourceStep.uses ?? []) {
      if (sourceUse.dishes.some(({ amount }) => amount === undefined)) continue
      const madeByDim = new Map<Dimension, number>()
      for (const { amount } of sourceUse.dishes) {
        if (amount === undefined) continue
        const base = toBase(amount)
        const dim = dimensionOf(base.unit)
        madeByDim.set(dim, (madeByDim.get(dim) ?? 0) + toThousandths(base.quantity))
      }
      if (madeByDim.size !== 1) continue
      const entry = [...madeByDim.entries()][0]
      if (entry === undefined) continue
      const [dim, made] = entry

      let taken = 0
      const consumerSteps: number[] = []
      content.steps.forEach((consumerStep, consumerIndex) => {
        if (consumerIndex === sourceIndex) return
        for (const use of consumerStep.uses ?? []) {
          if (use.fromStep !== sourceIndex) continue
          if (findPrepUse(sourceStep, use.food) !== sourceUse) continue
          let added = false
          for (const { amount } of use.dishes) {
            if (amount === undefined) continue
            const base = toBase(amount)
            if (dimensionOf(base.unit) !== dim) continue
            taken += toThousandths(base.quantity)
            added = true
          }
          if (added && !consumerSteps.includes(consumerIndex)) consumerSteps.push(consumerIndex)
        }
      })

      if (taken > made) {
        results.push({
          fromStep: sourceIndex,
          food: sourceUse.food.trim(),
          unit: baseUnit[dim],
          made: made / 1000,
          taken: taken / 1000,
          steps: consumerSteps
        })
      }
    }
  })

  return results
}
