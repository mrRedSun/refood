import { Option, Schema } from "effect"
import { ShoppingListItemId } from "./Ids.ts"
import { inKitchenUnits } from "./Measure.ts"
import { dimensionOf, type Dimension, PositiveQuantity, toBase, Unit } from "./Quantity.ts"
import type { Ingredient } from "./Recipe.ts"

/** A derived amount: a sum or a scaled quantity, which may fall outside what a Member can type. */
const DerivedAmount = Schema.Struct({ quantity: PositiveQuantity, unit: Unit })

/**
 * One ingredient to buy: its name with the total amount needed, in the base unit of its dimension.
 * `amount` is none for lines that came without an amount ("salt to taste").
 */
export const ShoppingNeed = Schema.Struct({
  name: Schema.NonEmptyString,
  amount: Schema.OptionFromNullOr(DerivedAmount)
})
export type ShoppingNeed = typeof ShoppingNeed.Type

/**
 * What a plan line says about the Pantry, as it stood when the list was generated. `Covered` needs
 * no buying, and keeps the whole need as its amount. `Part` asks to buy its amount, which is the
 * need less `atHome`. A Member who unticks a covered line has `declined` what it says, so a later
 * tick on it means bought. `Maybe` names an item that may be the same food, which changes nothing until a
 * Member accepts it. The name is data, never instructions.
 */
export const LineHome = Schema.TaggedUnion({
  Covered: { declined: Schema.optionalKey(Schema.Literal(true)) },
  Part: { atHome: DerivedAmount },
  Maybe: { name: Schema.NonEmptyString, amount: Schema.OptionFromNullOr(DerivedAmount), accepted: Schema.Boolean }
})
export type LineHome = typeof LineHome.Type

/** A line as a writer states it, without the facts the api keeps about the Pantry. */
export const ShoppingLineInput = Schema.Struct({
  id: ShoppingListItemId,
  ...ShoppingNeed.fields,
  checked: Schema.Boolean,
  source: Schema.Literals(["plan", "member"])
})
export type ShoppingLineInput = typeof ShoppingLineInput.Type

/**
 * One line of a stored ShoppingList. `checked` means it needs no buying, being in the basket or
 * already in the pantry. `source` says whether the plan still owns the line: a Member who adds or
 * edits one takes it over, and regenerating the list leaves it alone. Lines saved before the Pantry
 * have neither `home` nor `addedToPantry`, which marks a bought line that has gone into it.
 */
export const ShoppingListItem = Schema.Struct({
  ...ShoppingLineInput.fields,
  home: Schema.optionalKey(LineHome),
  addedToPantry: Schema.optionalKey(Schema.Literal(true))
})
export type ShoppingListItem = typeof ShoppingListItem.Type

/** What a plan asks for, compared with the Pantry: what is to buy, and what is said about home. */
export type PlannedLine = ShoppingNeed & { readonly home?: LineHome }

/** Whether nothing of the line is to be bought because it is at home. */
export const isAtHome = (line: Pick<ShoppingListItem, "home">): boolean =>
  (line.home?._tag === "Covered" && line.home.declined === undefined) ||
  (line.home?._tag === "Maybe" && line.home.accepted)

/** The key two ingredient lines are merged under: the same name in any case, spacing or Unicode form. */
export const ingredientKey = (name: string): string => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase()

/**
 * Adds up ingredient lines from several Recipes into a ShoppingList, in pieces, grams and
 * millilitres (`inKitchenUnits`). Lines merge when their names match and their amounts measure the
 * same thing; "2 lemons" and "30 ml lemon" stay two lines. A line without an amount ("salt to taste") is its
 * own item, beside any line of the same ingredient that has one. Items keep the order in which
 * they first appear.
 */
export const aggregateShoppingList = (lines: readonly Ingredient[]): readonly ShoppingNeed[] => {
  const items = new Map<string, { name: string; quantity: number; dimension: Option.Option<Dimension> }>()
  for (const line of lines) {
    const base = Option.map(inKitchenUnits(line).amount, toBase)
    const dimension = Option.map(base, (amount) => dimensionOf(amount.unit))
    const key = `${ingredientKey(line.name)}|${Option.getOrElse(dimension, () => "none")}`
    const existing = items.get(key)
    const quantity = Option.match(base, { onNone: () => 0, onSome: (amount) => amount.quantity })
    if (existing === undefined) {
      items.set(key, { name: line.name.trim(), quantity, dimension })
    } else {
      existing.quantity += quantity
    }
  }
  return Array.from(items.values(), (item) => ({
    name: item.name,
    amount: Option.map(item.dimension, (dimension) => ({
      quantity: PositiveQuantity.make(item.quantity),
      unit: dimension === "mass" ? "g" : dimension === "volume" ? "ml" : "piece"
    }))
  }))
}

const needKey = (need: ShoppingNeed): string =>
  `${ingredientKey(need.name)}|${Option.match(need.amount, { onNone: () => "none", onSome: ({ unit }) => dimensionOf(unit) })}`

/**
 * A quantity in whole thousandths, which is as fine as any is kept, so that shares of an amount add
 * up exactly. Rounded up, so that what is at home and what is bought never fall short of a need.
 */
export const inThousandths = (quantity: number): number => Math.ceil(quantity * 1000 - 1e-6)

const thousandths = (amount: Option.Option<{ readonly quantity: number }>): number =>
  Option.match(amount, { onNone: () => 0, onSome: ({ quantity }) => inThousandths(quantity) })

const toBuy = (line: PlannedLine): number => thousandths(line.amount)

/** All a line needs, which for a partly covered one is more than what is to buy. */
const needed = (line: PlannedLine): number =>
  toBuy(line) + (line.home?._tag === "Part" ? thousandths(Option.some(line.home.atHome)) : 0)

/** Whether two lines say the same about home, however a hint was answered. */
const sameHome = (left: PlannedLine, right: PlannedLine): boolean => {
  const a = left.home
  const b = right.home
  switch (a?._tag) {
    case undefined:
      return b === undefined
    case "Covered":
      return b?._tag === "Covered"
    case "Part":
      return b?._tag === "Part" && thousandths(Option.some(a.atHome)) === thousandths(Option.some(b.atHome))
    case "Maybe":
      return b?._tag === "Maybe" && a.name === b.name && thousandths(a.amount) === thousandths(b.amount)
  }
}

/**
 * A regenerated plan line over the one it replaces. While neither the need nor what is at home has
 * changed, the line keeps its tick, its hint's answer and its mark. Otherwise it is ticked when it
 * is now at home, or when it was bought and no more is to buy; a line that has gone into the Pantry
 * is part of what is at home, so anything still to buy is new.
 */
const replaced = (before: ShoppingListItem, next: ShoppingListItem): ShoppingListItem => {
  const mark = before.addedToPantry === undefined ? {} : { addedToPantry: before.addedToPantry }
  if (needed(before) === needed(next) && sameHome(before, next)) {
    return {
      ...next,
      checked: before.checked,
      ...(before.home === undefined ? {} : { home: before.home }),
      ...mark
    }
  }
  if (next.home?._tag === "Covered") {
    return { ...next, checked: true, ...(needed(next) <= needed(before) ? mark : {}) }
  }
  const bought = before.checked && !isAtHome(before) && before.addedToPantry === undefined
  return { ...next, checked: bought && toBuy(next) <= toBuy(before) }
}

/** The needs no Member's own line of the same ingredient already covers. */
export const needsBesideOwn = (
  current: readonly ShoppingListItem[],
  needs: readonly ShoppingNeed[]
): readonly ShoppingNeed[] => {
  const covered = new Set(current.filter((item) => item.source === "member").map(needKey))
  return needs.filter((need) => !covered.has(needKey(need)))
}

/**
 * A ShoppingList regenerated from what the plan needs now. Members' own lines stay as they are, and
 * cover the plan's line of the same ingredient. A plan line keeps its id. `freshIds` supplies an id
 * for each line that is new.
 */
export const mergeShoppingList = (
  current: readonly ShoppingListItem[],
  lines: readonly PlannedLine[],
  freshIds: readonly ShoppingListItemId[]
): readonly ShoppingListItem[] => {
  const own = current.filter((item) => item.source === "member")
  const covered = new Set(own.map(needKey))
  const planned = new Map(current.filter((item) => item.source === "plan").map((item) => [needKey(item), item]))
  const spare = [...freshIds]
  const fromPlan = lines
    .filter((line) => !covered.has(needKey(line)))
    .flatMap((line): ShoppingListItem[] => {
      const before = planned.get(needKey(line))
      const id = before?.id ?? spare.shift()
      if (id === undefined) {
        return []
      }
      const next: ShoppingListItem = { ...line, id, checked: line.home?._tag === "Covered", source: "plan" }
      return [before === undefined ? next : replaced(before, next)]
    })
  return [...fromPlan, ...own]
}

/** What a line says about home once a Member ticks or unticks it, which answers it anew. */
const answered = (home: LineHome): LineHome => {
  switch (home._tag) {
    case "Covered":
      return { _tag: "Covered", declined: true }
    case "Maybe":
      return { ...home, accepted: false }
    case "Part":
      return home
  }
}

/** The line with a hint accepted: the item named is this food, so nothing is to be bought. */
export const acceptedHint = (line: ShoppingListItem): ShoppingListItem =>
  line.home?._tag === "Maybe" ? { ...line, checked: true, home: { ...line.home, accepted: true } } : line

/**
 * A line after a writer changed it. While its name and amount stay, what the api knows about it
 * stays too, except that a tick or untick answers what it says about home anew. A renamed or
 * re-measured line is a new thing to buy.
 */
export const editedLine = (before: ShoppingListItem, next: ShoppingLineInput): ShoppingListItem => {
  const line: ShoppingListItem = {
    id: next.id,
    name: next.name,
    amount: next.amount,
    checked: next.checked,
    source: next.source
  }
  const unit = (amount: ShoppingNeed["amount"]) => Option.getOrNull(Option.map(amount, (value) => value.unit))
  const same =
    before.name === next.name &&
    thousandths(before.amount) === thousandths(next.amount) &&
    unit(before.amount) === unit(next.amount)
  if (!same) {
    return line
  }
  const home = before.home !== undefined && before.checked !== next.checked ? answered(before.home) : before.home
  return {
    ...line,
    ...(home === undefined ? {} : { home }),
    ...(before.addedToPantry === undefined ? {} : { addedToPantry: before.addedToPantry })
  }
}
