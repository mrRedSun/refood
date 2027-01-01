import { Data, Option, Result, Schema } from "effect"
import {
  matchNames,
  type PantryChange,
  PantryChange as Change,
  type PantryItem,
  type PantryItemChange,
  PantryName,
  PantryPlace,
  type PantryStock,
  PantryStockInput,
  PantryUsed,
  StapleLevel
} from "./Pantry.ts"
import { clipText } from "./Text.ts"
import { toKitchenAmount } from "./Measure.ts"
import { Amount, dimensionOf } from "./Quantity.ts"

// Changes that name their items instead of numbering them, which is how the chef and outside clients
// write them: a model copies a food's name far more reliably than an id and a version. The names are
// resolved against the items read under the Pantry's lock, so what is written is never stale.

/** A food's name as a tool takes it: shorter than the Pantry allows, since it is one food. */
export const FoodName = PantryName.check(Schema.isMaxLength(80))

const selected = {
  name: FoodName.annotate({ description: "The food's name, exactly as the Pantry lists it." }),
  place: Schema.optionalKey(PantryPlace.annotate({ description: "Where the item is, when two share a name." }))
}

export const NamedPantryChange = Schema.TaggedUnion({
  Add: {
    name: FoodName,
    amount: Schema.optionalKey(Amount),
    level: Schema.optionalKey(
      StapleLevel.annotate({ description: "For a food kept without an amount, such as salt or oil." })
    ),
    place: Schema.optionalKey(PantryPlace)
  },
  Use: {
    ...selected,
    used: Schema.Union([Schema.Literal("all"), Amount]).annotate({
      description: '"all" when it is used up or has run out, else the amount taken.'
    })
  },
  Set: {
    ...selected,
    rename: Schema.optionalKey(FoodName),
    amount: Schema.optionalKey(Amount),
    level: Schema.optionalKey(StapleLevel),
    moveTo: Schema.optionalKey(PantryPlace)
  },
  Remove: selected
})
export type NamedPantryChange = typeof NamedPantryChange.Type
type NamedOf<Tag extends NamedPantryChange["_tag"]> = Extract<NamedPantryChange, { readonly _tag: Tag }>

/** No item has this name. `similar` are the names that share its words. */
export class PantryNameNotFound extends Data.TaggedError("PantryNameNotFound")<{
  readonly itemName: string
  readonly similar: readonly string[]
}> {}

/** Items in several places have this name, and the change says no place. */
export class PantryNameAmbiguous extends Data.TaggedError("PantryNameAmbiguous")<{
  readonly itemName: string
  readonly places: readonly PantryPlace[]
}> {}

/** Food was added without an amount to an item that is measured. */
export class PantryAmountNeeded extends Data.TaggedError("PantryAmountNeeded")<{ readonly itemName: string }> {}

export type PantryNameRefusal = PantryNameNotFound | PantryNameAmbiguous | PantryAmountNeeded

const sameName = (items: readonly PantryItem[], name: string) =>
  items.filter((item) => matchNames(name, item.name) === "same")

/** Whether an amount can be taken from what an item holds. */
const takes = (item: PantryItem, amount: Amount): boolean =>
  Option.exists(
    toKitchenAmount(amount, item.name),
    (converted) => item.stock._tag === "Measured" && dimensionOf(converted.unit) === dimensionOf(item.stock.amount.unit)
  )

/**
 * The one item a change names. Among several, an item the amount can be taken from is preferred,
 * then the one in the given place; of several in one place, the older, as `Add` does.
 */
const find = (
  items: readonly PantryItem[],
  name: string,
  place: PantryPlace | undefined,
  amount: Option.Option<Amount>
): Result.Result<PantryItem, PantryNameRefusal> => {
  const named = sameName(items, name)
  const placed = named.filter((item) => item.place === place)
  const here = placed.length > 0 ? placed : named
  const fitting = Option.match(amount, {
    onNone: () => [],
    onSome: (taken) => here.filter((item) => takes(item, taken))
  })
  const found = fitting.length > 0 ? fitting : here
  const [first] = found
  if (first === undefined) {
    const similar = [
      ...new Set(items.filter((item) => matchNames(name, item.name) === "partial").map((item) => item.name))
    ].slice(0, 5)
    return Result.fail(new PantryNameNotFound({ itemName: name, similar }))
  }
  const places = [...new Set(found.map((item) => item.place))]
  return places.length > 1 ? Result.fail(new PantryNameAmbiguous({ itemName: name, places })) : Result.succeed(first)
}

const measured = (amount: Amount) => PantryStockInput.cases.Measured.make({ amount })
const staple = (level: StapleLevel) => PantryStockInput.cases.Staple.make({ level })

/**
 * An `Add` without an amount is food kept without one. Food added with an amount to a staple of the
 * same name only says that there is some again, so that no second item appears beside it.
 */
const added = (
  items: readonly PantryItem[],
  change: NamedOf<"Add">
): Result.Result<PantryChange, PantryNameRefusal> => {
  const named = sameName(items, change.name)
  const onlyStaples = named.length > 0 && named.every((item) => item.stock._tag === "Staple")
  const add = (stock: PantryStockInput) =>
    Change.cases.Add.make({
      name: change.name,
      stock,
      ...(change.place === undefined ? {} : { place: change.place })
    })
  if (change.amount !== undefined) {
    return Result.succeed(add(onlyStaples ? staple(change.level ?? "onHand") : measured(change.amount)))
  }
  if (change.level === undefined && named.some((item) => item.stock._tag === "Measured")) {
    return Result.fail(new PantryAmountNeeded({ itemName: change.name }))
  }
  return Result.succeed(add(staple(change.level ?? "onHand")))
}

const resolveOne = (
  items: readonly PantryItem[],
  change: NamedPantryChange
): Result.Result<PantryChange, PantryNameRefusal> => {
  if (change._tag === "Add") {
    return added(items, change)
  }
  const amount = change._tag === "Use" && change.used !== "all" ? Option.some(change.used) : Option.none()
  return Result.map(find(items, change.name, change.place, amount), ({ id: itemId, version }): PantryChange => {
    switch (change._tag) {
      case "Use":
        return Change.cases.Use.make({
          itemId,
          version,
          used:
            change.used === "all" ? PantryUsed.cases.All.make({}) : PantryUsed.cases.Part.make({ amount: change.used })
        })
      case "Set": {
        const stock =
          change.amount !== undefined
            ? measured(change.amount)
            : change.level === undefined
              ? undefined
              : staple(change.level)
        return Change.cases.Set.make({
          itemId,
          version,
          ...(change.rename === undefined ? {} : { name: change.rename }),
          ...(change.moveTo === undefined ? {} : { place: change.moveTo }),
          ...(stock === undefined ? {} : { stock })
        })
      }
      case "Remove":
        return Change.cases.Remove.make({ itemId, version })
    }
  })
}

/** Named changes as the changes `planPantry` takes, all of them or the first refusal. */
export const resolvePantryChanges = (
  items: readonly PantryItem[],
  changes: readonly NamedPantryChange[]
): Result.Result<readonly PantryChange[], PantryNameRefusal> =>
  Result.all(changes.map((change) => resolveOne(items, change)))

/** The most items one call removes or empties before a Member is asked to confirm it. */
export const maxClearedAtOnce = 10

const clears = (change: NamedPantryChange): boolean => {
  switch (change._tag) {
    case "Remove":
      return true
    case "Use":
      return change.used === "all"
    case "Set":
      return change.level === "out"
    case "Add":
      return false
  }
}

/** Whether changes empty so much that a Member should confirm them (docs/ARCHITECTURE.md). */
export const clearsMany = (changes: readonly NamedPantryChange[]): boolean =>
  changes.filter(clears).length > maxClearedAtOnce

/** Changes of several lists as what they came to, one entry for each item, in the order first touched. */
export const mergePantryChanges = (changes: readonly PantryItemChange[]): readonly PantryItemChange[] => {
  const merged = new Map<string, PantryItemChange>()
  for (const next of changes) {
    const id = next._tag === "Removed" ? next.before.id : next.after.id
    const first = merged.get(id)
    if (first === undefined) {
      merged.set(id, next)
    } else if (first._tag === "Added") {
      if (next._tag === "Removed") {
        merged.delete(id)
      } else {
        merged.set(id, { ...first, after: next.after })
      }
    } else if (first._tag === "Changed") {
      merged.set(
        id,
        next._tag === "Removed" ? { ...next, before: first.before } : { ...next, _tag: "Changed", before: first.before }
      )
    }
    // Nothing changes an item after it is removed.
  }
  return [...merged.values()]
}

/** An item's stock in a few words, for a model: "500 ml", "3 piece", "low". */
export const pantryStockText = (stock: PantryStock): string =>
  stock._tag === "Staple" ? stock.level : `${String(stock.amount.quantity)} ${stock.amount.unit}`

/** An item as a model reads it. */
export const pantryLineText = (item: Pick<PantryItem, "name" | "stock">) => ({
  name: clipText(item.name, 80, { measure: "graphemes", ellipsis: "…" }),
  has: pantryStockText(item.stock)
})
