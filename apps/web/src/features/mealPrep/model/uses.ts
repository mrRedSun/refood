// How much of a food goes into a step, including totals across units and amounts resolved from
// earlier steps. Pure.
import { type Amount, findPrepUse, PositiveQuantity, type PrepStep, type PrepUse, type Unit } from "@refood/domain"

/** Sums amounts grouped by unit in order of appearance, in thousandths so tenths add up exactly. */
export const sumAmounts = (amounts: readonly Amount[]): readonly Amount[] => {
  const byUnit = new Map<Unit, number>()
  for (const { quantity, unit } of amounts) {
    byUnit.set(unit, (byUnit.get(unit) ?? 0) + Math.round(quantity * 1000))
  }
  return Array.from(byUnit, ([unit, thousandths]) => ({
    unit,
    quantity: PositiveQuantity.make(thousandths / 1000)
  }))
}

/** What a single dish takes of a food in a step. */
export type ResolvedDishAmount =
  | { readonly _tag: "Amount"; readonly amount: Amount }
  | { readonly _tag: "ToTaste" }
  | { readonly _tag: "ItsShare" }
  | { readonly _tag: "AllOfIt" }

export interface ResolvedDish {
  readonly dish: number
  readonly amount: ResolvedDishAmount
}

/** The total shown in the right column of a food's top line. Never empty. */
export type ResolvedTotal =
  | { readonly _tag: "Amounts"; readonly amounts: readonly Amount[]; readonly plusToTaste: boolean }
  | { readonly _tag: "InAll"; readonly amounts: readonly Amount[] }
  | { readonly _tag: "ToTaste" }
  | { readonly _tag: "AllOfIt" }

export interface ResolvedUse {
  readonly total: ResolvedTotal
  readonly dishes: readonly ResolvedDish[]
}

type FromStepLookup =
  | { readonly _tag: "Exact"; readonly amount: Amount }
  | { readonly _tag: "InAll"; readonly amounts: readonly Amount[] }
  | { readonly _tag: "Unknown" }

const explicitAmounts = (use: PrepUse): readonly Amount[] =>
  sumAmounts(use.dishes.flatMap(({ amount }) => (amount === undefined ? [] : [amount])))

/** How many later steps directly draw `dish` from `sourceUse` at `sourceIndex`, and whether any unlisted dish draws from it. */
const consumerInfo = (
  steps: readonly PrepStep[],
  sourceIndex: number,
  sourceStep: PrepStep,
  sourceUse: PrepUse,
  dish: number
): { readonly sameDishCount: number; readonly hasUnlistedDish: boolean } => {
  const listed = new Set(sourceUse.dishes.map((entry) => entry.dish))
  let sameDishCount = 0
  let hasUnlistedDish = false
  steps.forEach((step, idx) => {
    if (idx === sourceIndex) return
    for (const candidate of step.uses ?? []) {
      if (candidate.fromStep !== sourceIndex) continue
      if (findPrepUse(sourceStep, candidate.food) !== sourceUse) continue
      if (candidate.dishes.some((entry) => entry.dish === dish)) sameDishCount += 1
      if (candidate.dishes.some((entry) => !listed.has(entry.dish))) hasUnlistedDish = true
    }
  })
  return { sameDishCount, hasUnlistedDish }
}

const lookupFromStep = (
  steps: readonly PrepStep[],
  food: string,
  dish: number,
  fromStep: number,
  visited: ReadonlySet<number>
): FromStepLookup => {
  if (fromStep < 0 || fromStep >= steps.length || visited.has(fromStep)) return { _tag: "Unknown" }
  const sourceStep = steps[fromStep]
  if (sourceStep === undefined) return { _tag: "Unknown" }
  const sourceUse = findPrepUse(sourceStep, food)
  if (sourceUse === undefined) return { _tag: "Unknown" }

  const nextVisited = new Set(visited)
  nextVisited.add(fromStep)
  const totals = explicitAmounts(sourceUse)
  const entry = sourceUse.dishes.find((item) => item.dish === dish)

  if (entry !== undefined) {
    if (entry.amount !== undefined) {
      const { sameDishCount, hasUnlistedDish } = consumerInfo(steps, fromStep, sourceStep, sourceUse, dish)
      const incompleteSource = sourceUse.dishes.some((item) => item.amount === undefined)
      if (sameDishCount > 1 || hasUnlistedDish || incompleteSource) {
        return { _tag: "InAll", amounts: totals }
      }
      return { _tag: "Exact", amount: entry.amount }
    }
    if (sourceUse.fromStep !== undefined) {
      return lookupFromStep(steps, sourceUse.food, dish, sourceUse.fromStep, nextVisited)
    }
    return totals.length > 0 ? { _tag: "InAll", amounts: totals } : { _tag: "Unknown" }
  }

  // `dish` was not listed in `sourceUse.dishes`: never present the source's combined total as this dish's share.
  if (totals.length > 0) return { _tag: "InAll", amounts: totals }
  if (sourceUse.fromStep !== undefined) {
    const deeper = lookupFromStep(steps, sourceUse.food, dish, sourceUse.fromStep, nextVisited)
    if (deeper._tag === "Exact") return { _tag: "InAll", amounts: [deeper.amount] }
    return deeper
  }
  return { _tag: "Unknown" }
}

/**
 * Resolves the total and per-dish amounts for `use` at `stepIndex`, summing mixed units in order of
 * appearance and following `fromStep` chains for already-saved meal preps without explicit amounts.
 */
export const resolveUse = (steps: readonly PrepStep[], stepIndex: number, use: PrepUse): ResolvedUse => {
  if (use.fromStep === undefined) {
    const amounts = explicitAmounts(use)
    const hasMissing = use.dishes.some(({ amount }) => amount === undefined)
    const dishes: readonly ResolvedDish[] = use.dishes.map(({ dish, amount }) => ({
      dish,
      amount: amount === undefined ? { _tag: "ToTaste" } : { _tag: "Amount", amount }
    }))
    const total: ResolvedTotal =
      amounts.length === 0 ? { _tag: "ToTaste" } : { _tag: "Amounts", amounts, plusToTaste: hasMissing }
    return { total, dishes }
  }

  const fromStep = use.fromStep
  const lookups = use.dishes.map(({ dish, amount }) => ({
    dish,
    lookup:
      amount !== undefined
        ? ({ _tag: "Exact", amount } as const)
        : lookupFromStep(steps, use.food, dish, fromStep, new Set([stepIndex]))
  }))

  const exact = lookups.flatMap(({ lookup }) => (lookup._tag === "Exact" ? [lookup.amount] : []))
  if (exact.length === lookups.length) {
    return {
      total: { _tag: "Amounts", amounts: sumAmounts(exact), plusToTaste: false },
      dishes: lookups.map(({ dish, lookup }) => ({
        dish,
        amount: lookup._tag === "Exact" ? { _tag: "Amount", amount: lookup.amount } : { _tag: "ItsShare" }
      }))
    }
  }

  const inAll = lookups.find(
    (
      entry
    ): entry is {
      readonly dish: number
      readonly lookup: { readonly _tag: "InAll"; readonly amounts: readonly Amount[] }
    } => entry.lookup._tag === "InAll"
  )
  if (inAll !== undefined) {
    return {
      total: { _tag: "InAll", amounts: inAll.lookup.amounts },
      dishes: lookups.map(({ dish, lookup }) => ({
        dish,
        amount: lookup._tag === "Exact" ? { _tag: "Amount", amount: lookup.amount } : { _tag: "ItsShare" }
      }))
    }
  }

  return {
    total: { _tag: "AllOfIt" },
    dishes: lookups.map(({ dish, lookup }) => ({
      dish,
      amount:
        lookup._tag === "Exact"
          ? { _tag: "Amount", amount: lookup.amount }
          : lookups.length === 1
            ? { _tag: "AllOfIt" }
            : { _tag: "ItsShare" }
    }))
  }
}
