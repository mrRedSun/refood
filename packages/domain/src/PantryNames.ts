import { Data, Option, Result, Schema } from "effect"
import {
  homeMadeFields,
  type HomeMadeInput,
  matchNames,
  type PantryChange,
  PantryChange as Change,
  type PantryItem,
  type PantryItemChange,
  PantryName,
  pantryNameKey,
  PantryPlace,
  PantryStock,
  PantryStockInput,
  PantryUsed,
  StapleLevel
} from "./Pantry.ts"
import { clipText } from "./Text.ts"
import type { PantryItemId } from "./Ids.ts"
import type { Reservation, ReservationInput } from "./Meals.ts"
import { roundedAmount, toKitchenAmount } from "./Measure.ts"
import { Amount, dimensionOf, PositiveQuantity } from "./Quantity.ts"

// Changes that name their items instead of numbering them, which is how the chef and outside clients
// write them: a model copies a food's name far more reliably than an id and a version. The names are
// resolved against the items read under the Pantry's lock, so what is written is never stale.

/** A food's name as a tool takes it: shorter than the Pantry allows, since it is one food. */
export const maxFoodNameLength = 80
export const FoodName = PantryName.check(Schema.isMaxLength(maxFoodNameLength))

/** The shares of a food a Member says they used, and into how many each cuts it. */
const parts = { half: 2, third: 3, quarter: 4 }
const Share = Schema.Literals(["half", "third", "quarter"])
type Share = typeof Share.Type

// Every key is required, and `null` stands for what was not said. A model held to a tool's schema
// writes the keys in the order the schema lists them, so a key it may leave out is one it can skip
// past and then no longer write.
const orNull = <S extends Schema.Top>(schema: S) => Schema.NullOr(schema)

const place = (description: string) => orNull(PantryPlace).annotate({ description })
const whichPlace = place("Where the item is, when two share a name; otherwise null.")

const selected = {
  name: FoodName.annotate({ description: "The food's name, exactly as the Pantry lists it." }),
  place: whichPlace
}

const level = orNull(StapleLevel).annotate({
  description: "For a food kept without an amount, such as salt or oil; otherwise null."
})

/** What is said of food made at home; null for what was not said. */
const madeDetails = {
  description: orNull(homeMadeFields.description),
  madeOn: orNull(homeMadeFields.madeOn),
  bestBefore: orNull(homeMadeFields.bestBefore),
  howToUse: orNull(homeMadeFields.howToUse).annotate({
    description: "How to use it weeks later, such as how to thaw and finish it."
  }),
  recipeId: orNull(homeMadeFields.recipeId).annotate({ description: "The Recipe it was made from." })
}

export const NamedPantryChange = Schema.TaggedUnion({
  Add: {
    name: FoodName,
    amount: orNull(Amount).annotate({ description: "How much was bought; null when it was not said." }),
    level,
    place: place("Where it is kept; null for a food already listed.")
  },
  Use: {
    ...selected,
    used: Schema.Union([Schema.Literal("all"), Share, Amount]).annotate({
      description:
        '"all" when it is used up or has run out; "half", "third" or "quarter" for that share of it; else the amount taken.'
    })
  },
  Set: {
    ...selected,
    rename: orNull(FoodName),
    amount: orNull(Amount),
    level,
    moveTo: orNull(PantryPlace)
  },
  Remove: selected,
  // Food made at home is a case of its own, so that the other changes keep their few keys.
  AddMade: {
    name: FoodName,
    amount: orNull(Amount),
    level,
    place: place("Where it is kept."),
    ...madeDetails
  },
  Describe: { ...selected, ...madeDetails }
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

/** A share was used of a food kept without an amount, so how much that is is not known. */
export class PantryShareUnknown extends Data.TaggedError("PantryShareUnknown")<{ readonly itemName: string }> {}

export type PantryNameRefusal = PantryNameNotFound | PantryNameAmbiguous | PantryAmountNeeded | PantryShareUnknown

const sameName = (items: readonly PantryItem[], name: string) =>
  items.filter((item) => matchNames(name, item.name) === "same")

/** Whether an amount can be taken from what an item holds. */
const takes = (item: PantryItem, amount: Amount): boolean =>
  Option.exists(
    toKitchenAmount(amount, item.name),
    (converted) => item.stock._tag === "Measured" && dimensionOf(converted.unit) === dimensionOf(item.stock.amount.unit)
  )

/**
 * The one item a change names. Among several, one in the given place is preferred, then one what was
 * used can be taken from, then one of exactly that name rather than another form of it; of several
 * in one place, the older, as `Add` does.
 */
const find = (
  items: readonly PantryItem[],
  name: string,
  place: PantryPlace | null,
  fits: (item: PantryItem) => boolean
): Result.Result<PantryItem, PantryNameRefusal> => {
  const named = sameName(items, name)
  const placed = named.filter((item) => item.place === place)
  const here = placed.length > 0 ? placed : named
  const fitting = here.filter(fits)
  const usable = fitting.length > 0 ? fitting : here
  const exact = usable.filter((item) => pantryNameKey(item.name) === pantryNameKey(name))
  const found = exact.length > 0 ? exact : usable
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

/** The details that were said, without the ones that were not. */
const said = (change: NamedOf<"AddMade"> | NamedOf<"Describe">): HomeMadeInput => ({
  ...(change.description === null ? {} : { description: change.description }),
  ...(change.madeOn === null ? {} : { madeOn: change.madeOn }),
  ...(change.bestBefore === null ? {} : { bestBefore: change.bestBefore }),
  ...(change.howToUse === null ? {} : { howToUse: change.howToUse }),
  ...(change.recipeId === null ? {} : { recipeId: change.recipeId })
})

/** Food made at home is always an item of its own. */
const made = (change: NamedOf<"AddMade">): PantryChange =>
  Change.cases.Add.make({
    name: change.name,
    stock: change.amount === null ? staple(change.level ?? "onHand") : measured(change.amount),
    ...(change.place === null ? {} : { place: change.place }),
    homeMade: said(change)
  })

/** Food to set aside for a meal, named as the Pantry lists it. */
export const NamedReservation = Schema.Struct({
  name: selected.name,
  place: whichPlace,
  amount: Amount
})
export type NamedReservation = typeof NamedReservation.Type

/** Named reservations as the ones a MealSlot takes, all of them or the first refusal. */
export const resolveReservations = (
  items: readonly PantryItem[],
  wanted: readonly NamedReservation[]
): Result.Result<readonly ReservationInput[], PantryNameRefusal> =>
  Result.all(
    wanted.map(({ amount, name, place }) =>
      Result.map(
        find(items, name, place, (item) => takes(item, amount)),
        (item) => ({ pantryItemId: item.id, amount })
      )
    )
  )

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
      ...(change.place === null ? {} : { place: change.place })
    })
  if (change.amount !== null) {
    return Result.succeed(add(onlyStaples ? staple(change.level ?? "onHand") : measured(change.amount)))
  }
  if (change.level === null && named.some((item) => item.stock._tag === "Measured")) {
    return Result.fail(new PantryAmountNeeded({ itemName: change.name }))
  }
  return Result.succeed(add(staple(change.level ?? "onHand")))
}

/** What was used as `planPantry` takes it: a share is worked out here, from what the item holds. */
const usedOf = (item: PantryItem, used: NamedOf<"Use">["used"]): Result.Result<PantryUsed, PantryNameRefusal> => {
  if (used === "all") {
    return Result.succeed(PantryUsed.cases.All.make({}))
  }
  if (typeof used !== "string") {
    return Result.succeed(PantryUsed.cases.Part.make({ amount: used }))
  }
  if (item.stock._tag === "Staple") {
    return Result.fail(new PantryShareUnknown({ itemName: item.name }))
  }
  const { quantity, unit } = item.stock.amount
  const share = quantity / parts[used]
  // A share of very little rounds to nothing, and is then taken as it is.
  const amount = { quantity: PositiveQuantity.make(roundedAmount(share) || share), unit }
  return Result.succeed(PantryUsed.cases.Part.make({ amount }))
}

/** Whether what a `Use` says was used can be taken from an item. */
const usable =
  (used: NamedOf<"Use">["used"]) =>
  (item: PantryItem): boolean => {
    if (used === "all") {
      return false
    }
    return typeof used === "string" ? item.stock._tag === "Measured" : takes(item, used)
  }

const resolveOne = (
  items: readonly PantryItem[],
  change: NamedPantryChange
): Result.Result<PantryChange, PantryNameRefusal> => {
  if (change._tag === "Add") {
    return added(items, change)
  }
  if (change._tag === "AddMade") {
    return Result.succeed(made(change))
  }
  const fits = change._tag === "Use" ? usable(change.used) : () => false
  const found = find(items, change.name, change.place, fits)
  return Result.flatMap(found, (item): Result.Result<PantryChange, PantryNameRefusal> => {
    const { id: itemId, version } = item
    switch (change._tag) {
      case "Use":
        return Result.map(usedOf(item, change.used), (used) => Change.cases.Use.make({ itemId, version, used }))
      case "Set": {
        const stock =
          change.amount !== null ? measured(change.amount) : change.level === null ? undefined : staple(change.level)
        return Result.succeed(
          Change.cases.Set.make({
            itemId,
            version,
            ...(change.rename === null ? {} : { name: change.rename }),
            ...(change.moveTo === null ? {} : { place: change.moveTo }),
            ...(stock === undefined ? {} : { stock })
          })
        )
      }
      case "Remove":
        return Result.succeed(Change.cases.Remove.make({ itemId, version }))
      case "Describe":
        return Result.succeed(Change.cases.Set.make({ itemId, version, homeMade: said(change) }))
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
    case "AddMade":
    case "Describe":
      return false
  }
}

/** Whether changes empty so much that a Member should confirm them (docs/ARCHITECTURE.md). */
export const clearsMany = (changes: readonly NamedPantryChange[]): boolean =>
  changes.filter(clears).length > maxClearedAtOnce

/** The names and places a change leaves written: where it found the food, and where it put it. */
const written = (change: NamedPantryChange) => {
  const found = { name: change.name, place: change.place }
  return change._tag === "Set"
    ? [found, { name: change.rename ?? change.name, place: change.moveTo ?? change.place }]
    : [found]
}

/**
 * The foods a call would write again after an earlier call of the same run wrote them. A run records
 * one message, so such a call is the model repeating or second-guessing what is already recorded.
 */
export const rewrittenPantryFoods = (
  done: readonly NamedPantryChange[],
  next: readonly NamedPantryChange[]
): readonly string[] => {
  const earlier = done.flatMap(written)
  return next
    .filter((change) =>
      earlier.some(
        ({ name, place }) =>
          matchNames(name, change.name) === "same" &&
          (place === null || change.place === null || place === change.place)
      )
    )
    .map((change) => change.name)
}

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

/** How much of an item the meals not yet eaten hold, or none when they hold nothing of it. */
export const reservedText = (itemId: PantryItemId, held: readonly Reservation[]): string | undefined => {
  const ofItem = held.filter((reservation) => reservation.pantryItemId === itemId)
  const [first] = ofItem
  return first === undefined
    ? undefined
    : pantryStockText(
        PantryStock.cases.Measured.make({
          amount: {
            quantity: PositiveQuantity.make(ofItem.reduce((sum, { amount }) => sum + amount.quantity, 0)),
            unit: first.amount.unit
          }
        })
      )
}

/** An item as a model reads it. */
export const pantryLineText = (item: Pick<PantryItem, "name" | "stock">) => ({
  name: clipText(item.name, 80, { measure: "graphemes", ellipsis: "…" }),
  has: pantryStockText(item.stock)
})

/** As `pantryLineText`, with `reserved`: the part of `has` that is set aside for planned meals. */
export const heldLineText = (item: Pick<PantryItem, "id" | "name" | "stock">, held: readonly Reservation[]) => {
  const reserved = reservedText(item.id, held)
  return { ...pantryLineText(item), ...(reserved === undefined ? {} : { reserved }) }
}
