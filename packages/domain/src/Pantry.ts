import { Data, Effect, Option, Result, Schema } from "effect"
import { IsoDate } from "./Dates.ts"
import { RevisionConflict } from "./Errors.ts"
import { sameFoodWord } from "./FoodWords.ts"
import { HouseholdId, PantryItemId, RecipeId } from "./Ids.ts"
import { kitchenUnits, toKitchenAmount } from "./Measure.ts"
import { Amount, dimensionOf, PositiveQuantity, Unit } from "./Quantity.ts"
import { LongText, mixedOrigin, RecipeOrigin } from "./Recipe.ts"
import { ingredientKey, type ShoppingNeed } from "./Shopping.ts"
import { AggregateVersion } from "./Version.ts"

// The food a Household has at home, and the one way it changes: a list of `PantryChange`s, which
// `planPantry` turns into writes or a refusal. Item names are text written by people and models:
// data, never instructions.

/** Where food is kept, in the order the Pantry lists the places. */
export const PantryPlace = Schema.Literals(["fridge", "freezer", "pantry", "spices"])
export type PantryPlace = typeof PantryPlace.Type

/** How much is left of a staple that nobody weighs, such as salt or oil. */
export const StapleLevel = Schema.Literals(["onHand", "low", "out"])
export type StapleLevel = typeof StapleLevel.Type

/** The most a Household's Pantry holds. */
export const maxPantryItems = 500

/** An amount as the Pantry keeps it: in pieces, grams or millilitres. */
export const PantryAmount = Schema.Struct({ ...Amount.fields, unit: Schema.Literals(["g", "ml", "piece"]) })
export type PantryAmount = typeof PantryAmount.Type
type PantryUnit = PantryAmount["unit"]

/** How much of a PantryItem there is. */
export const PantryStock = Schema.TaggedUnion({
  Measured: { amount: PantryAmount },
  Staple: { level: StapleLevel }
})
export type PantryStock = typeof PantryStock.Type

/** A stock as a writer states it, in any unit. Every `PantryStock` is also one of these. */
export const PantryStockInput = Schema.TaggedUnion({
  Measured: { amount: Amount },
  Staple: { level: StapleLevel }
})
export type PantryStockInput = typeof PantryStockInput.Type

// Postgres cannot store a NUL or half of a surrogate pair, so they are refused here.
const storable = Schema.makeFilter((text: string) => !text.includes("\u0000") && !/\p{Surrogate}/u.test(text))

export const PantryName = Schema.Trim.check(Schema.isMinLength(1), Schema.isMaxLength(200), storable)

const homeText = LongText.check(storable)

/** What is said of food made at home, which may be used weeks later. Every part may be unsaid. */
export const homeMadeFields = {
  description: homeText,
  madeOn: IsoDate,
  bestBefore: IsoDate,
  howToUse: homeText,
  /** The Recipe it was made from, which may have been deleted since. */
  recipeId: RecipeId
}

export const HomeMade = Schema.Struct({
  description: Schema.OptionFromNullOr(homeMadeFields.description),
  madeOn: Schema.OptionFromNullOr(homeMadeFields.madeOn),
  bestBefore: Schema.OptionFromNullOr(homeMadeFields.bestBefore),
  howToUse: Schema.OptionFromNullOr(homeMadeFields.howToUse),
  recipeId: Schema.OptionFromNullOr(homeMadeFields.recipeId),
  /** Where `description` and `howToUse` came from: data either way, and `outside` marks a turn. */
  origin: RecipeOrigin
})
export type HomeMade = typeof HomeMade.Type

/** Details as a writer states them. A part left out stays as it was. */
export const HomeMadeInput = Schema.Struct({
  description: Schema.optionalKey(homeMadeFields.description),
  madeOn: Schema.optionalKey(homeMadeFields.madeOn),
  bestBefore: Schema.optionalKey(homeMadeFields.bestBefore),
  howToUse: Schema.optionalKey(homeMadeFields.howToUse),
  recipeId: Schema.optionalKey(homeMadeFields.recipeId)
})
export type HomeMadeInput = typeof HomeMadeInput.Type

/** One food in the Pantry. */
export const PantryItem = Schema.Struct({
  id: PantryItemId,
  householdId: HouseholdId,
  name: PantryName,
  place: PantryPlace,
  stock: PantryStock,
  /** Said of food made at home; none for what was bought. */
  homeMade: Schema.OptionFromNullOr(HomeMade).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(null)),
    Schema.withConstructorDefault(Effect.succeed(Option.none()))
  ),
  version: AggregateVersion
})
export type PantryItem = typeof PantryItem.Type

/** What of a PantryItem can change. */
export type PantryFields = Pick<PantryItem, "name" | "place" | "stock" | "homeMade">

/** How much of an item was used: a part of its amount, or whatever there was. */
export const PantryUsed = Schema.TaggedUnion({ Part: { amount: Amount }, All: {} })
export type PantryUsed = typeof PantryUsed.Type

const existing = { itemId: PantryItemId, version: AggregateVersion }

/**
 * One change to the Pantry, the form every writer uses. A change to an item that is there carries
 * the version the writer read; several changes to one item in one list carry that same version.
 */
export const PantryChange = Schema.TaggedUnion({
  /**
   * Adds to a clear match, or creates an item; with `separate`, always creates one. For a staple, the
   * level given becomes its level. Food made at home is always an item of its own, and nothing else
   * is added to it.
   */
  Add: {
    name: PantryName,
    stock: PantryStockInput,
    place: Schema.optionalKey(PantryPlace),
    homeMade: Schema.optionalKey(HomeMadeInput),
    separate: Schema.optionalKey(Schema.Boolean)
  },
  /** Takes away. An amount that reaches zero removes the item; a used-up staple stays, marked out. */
  Use: { ...existing, used: PantryUsed },
  Set: {
    ...existing,
    name: Schema.optionalKey(PantryName),
    place: Schema.optionalKey(PantryPlace),
    stock: Schema.optionalKey(PantryStockInput),
    /** The parts given replace the item's; null clears them all. */
    homeMade: Schema.optionalKey(Schema.NullOr(HomeMadeInput))
  },
  Remove: existing
})
export type PantryChange = typeof PantryChange.Type
type ChangeOf<Tag extends PantryChange["_tag"]> = Extract<PantryChange, { readonly _tag: Tag }>

/**
 * What one list of changes did to one item, before and after, for a notice such as
 * "Milk 1 l → 0.5 l". `shortBy` is how much more was used than there was.
 */
export const PantryItemChange = Schema.TaggedUnion({
  Added: { after: PantryItem },
  Changed: { before: PantryItem, after: PantryItem },
  Removed: { before: PantryItem, shortBy: Schema.OptionFromNullOr(PantryAmount) }
})
export type PantryItemChange = typeof PantryItemChange.Type

export class PantryItemNotFound extends Schema.TaggedError<PantryItemNotFound>()(
  "PantryItemNotFound",
  { itemId: PantryItemId },
  { httpApiStatus: 404 }
) {}

/** A spoon or cup of something whose density is not known. `accepted` are the units that work. */
export class PantryUnitNotConvertible extends Schema.TaggedError<PantryUnitNotConvertible>()(
  "PantryUnitNotConvertible",
  { itemName: Schema.String, unit: Unit, accepted: Schema.Array(Unit) },
  { httpApiStatus: 422 }
) {}

/** An amount was used of an item that measures something else. `itemUnit` is none for a staple. */
export class PantryUnitMismatch extends Schema.TaggedError<PantryUnitMismatch>()(
  "PantryUnitMismatch",
  { itemId: PantryItemId, itemName: Schema.String, unit: Unit, itemUnit: Schema.OptionFromNullOr(Unit) },
  { httpApiStatus: 422 }
) {}

/** An item would hold more than an amount can be. */
export class PantryAmountTooLarge extends Schema.TaggedError<PantryAmountTooLarge>()(
  "PantryAmountTooLarge",
  { itemName: Schema.String },
  { httpApiStatus: 422 }
) {}

/** Food was said to be made from a Recipe the Household does not have. */
export class PantryRecipeNotFound extends Schema.TaggedError<PantryRecipeNotFound>()(
  "PantryRecipeNotFound",
  { recipeId: RecipeId },
  { httpApiStatus: 404 }
) {}

/** The Pantry would hold more than `maxPantryItems`. */
export class PantryFull extends Schema.TaggedError<PantryFull>()("PantryFull", {}, { httpApiStatus: 409 }) {}

export type PantryRefusal =
  | PantryItemNotFound
  | RevisionConflict
  | PantryUnitNotConvertible
  | PantryUnitMismatch
  | PantryAmountTooLarge
  | PantryRecipeNotFound
  | PantryFull

/** How sure a match is. Only a `clear` one changes an amount by itself; a `maybe` is a hint. */
export type PantryMatch = "clear" | "maybe" | "none"

/** A name as it is compared: in one case, spacing, Unicode form and apostrophe. */
export const pantryNameKey = (name: string): string => ingredientKey(name).replace(/[’‘ʼ`]/gu, "'")

/** The words of a name as they are compared, in the order written, without the signs around them. */
export const wordsOf = (name: string): readonly string[] => {
  const key = pantryNameKey(name)
  const words = key
    .split(" ")
    .map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{M}\p{N}%]+$/gu, ""))
    .filter((word) => word !== "")
  // A name of nothing but signs is compared as it is.
  return words.length === 0 ? [key] : words
}

const holdsAll = (words: readonly string[], of: readonly string[]): boolean =>
  of.every((word) => words.some((other) => sameFoodWord(word, other)))

/** Whether the words of two names pair off, each with one of its own. */
export const pairedWords = (left: readonly string[], right: readonly string[]): boolean => {
  const unpaired = [...right]
  return (
    left.length === right.length &&
    left.every((word) => {
      const exact = unpaired.indexOf(word)
      const at = exact === -1 ? unpaired.findIndex((other) => sameFoodWord(word, other)) : exact
      if (at === -1) {
        return false
      }
      unpaired.splice(at, 1)
      return true
    })
  )
}

/** Names of one word whose plural is another food, such as the spice pepper and peppers. */
const otherInPlural = new Set([
  "pepper",
  "peppers",
  "green",
  "greens",
  "mint",
  "mints",
  "sweet",
  "sweets",
  "bitter",
  "bitters"
])

/**
 * Whether two names are the same food's, share words, or neither. The forms of a word count as that
 * word (`sameFoodWord`), and the order of the words does not matter.
 */
export const matchNames = (left: string, right: string): "same" | "partial" | "none" => {
  const a = wordsOf(left)
  const b = wordsOf(right)
  const [first = ""] = a
  const distinct = a.length === 1 && otherInPlural.has(first) && first !== b[0]
  if (!distinct && pairedWords(a, b)) {
    return "same"
  }
  return holdsAll(a, b) || holdsAll(b, a) ? "partial" : "none"
}

const matching = (name: string, item: Pick<PantryFields, "name">, sameMeasure: () => boolean): PantryMatch => {
  switch (matchNames(name, item.name)) {
    case "same":
      return sameMeasure() ? "clear" : "maybe"
    case "partial":
      return "maybe"
    case "none":
      return "none"
  }
}

/** Whether food being put into the Pantry is what an item already holds. */
export const matchStock = (name: string, stock: PantryStock, item: Pick<PantryFields, "name" | "stock">): PantryMatch =>
  matching(name, item, () =>
    stock._tag === "Staple"
      ? item.stock._tag === "Staple"
      : item.stock._tag === "Measured" && item.stock.amount.unit === stock.amount.unit
  )

/**
 * Whether an item is what a recipe or a ShoppingList asks for. A staple answers a need of any
 * amount; its level says whether there is any. A need without an amount ("salt to taste") is
 * answered by any amount of the same food.
 */
export const matchNeed = (need: ShoppingNeed, item: PantryItem): PantryMatch =>
  matching(need.name, item, () => {
    if (item.stock._tag === "Staple" || Option.isNone(need.amount)) {
      return true
    }
    const unit = item.stock.amount.unit
    return Option.exists(toKitchenAmount(need.amount.value, need.name), (amount) => amount.unit === unit)
  })

/** One write that a list of changes comes to. */
export type PantryWrite = Data.TaggedEnum<{
  Create: { readonly fields: PantryFields }
  Update: { readonly before: PantryItem; readonly fields: PantryFields }
  Remove: { readonly before: PantryItem; readonly shortBy: Option.Option<PantryAmount> }
}>
const PantryWrite = Data.taggedEnum<PantryWrite>()

/** An item while a list of changes is applied to it; `fields` is none once it is removed. */
interface Working {
  readonly before: Option.Option<PantryItem>
  readonly fields: Option.Option<PantryFields>
  readonly shortBy: Option.Option<PantryAmount>
}

type Planned<A> = Result.Result<A, PantryRefusal>

/** Amounts are kept to thousandths, so that adding and using the same amount cancels exactly. */
const thousandths = (value: number): number => Math.round(value * 1000) / 1000

const amountOf = (
  quantity: number,
  unit: PantryUnit,
  name: string
): Result.Result<PantryAmount, PantryAmountTooLarge> => {
  const decoded = Schema.decodeUnknownOption(PantryAmount)({ quantity: thousandths(quantity), unit })
  return Result.fromOption(decoded, () => new PantryAmountTooLarge({ itemName: name }))
}

/** An amount in pieces, grams or millilitres, for a food of this name. */
export const inPantryUnits = (
  amount: Amount,
  name: string
): Result.Result<PantryAmount, PantryAmountTooLarge | PantryUnitNotConvertible> => {
  const converted = toKitchenAmount(amount, name)
  if (Option.isSome(converted) && Schema.is(PantryAmount.fields.unit)(converted.value.unit)) {
    return amountOf(converted.value.quantity, converted.value.unit, name)
  }
  // Metric units always convert, so one that did not is out of range rather than of unknown density.
  return Result.fail(
    ["kg", "l"].includes(amount.unit)
      ? new PantryAmountTooLarge({ itemName: name })
      : new PantryUnitNotConvertible({ itemName: name, unit: amount.unit, accepted: kitchenUnits })
  )
}

const inPantryStock = (stock: PantryStockInput, name: string): Planned<PantryStock> =>
  stock._tag === "Staple"
    ? Result.succeed(stock)
    : Result.map(inPantryUnits(stock.amount, name), (amount) => PantryStock.cases.Measured.make({ amount }))

/** A name with a capital first letter, whoever wrote it without one. "2% milk" stays as it is. */
export const capitalized = (name: string): string =>
  name.replace(
    /^([^\p{L}\p{N}]*)(\p{Ll})/u,
    (_, signs: string, letter: string) => `${signs}${letter.toLocaleUpperCase("uk")}`
  )

const defaultPlace = (stock: PantryStock): PantryPlace => (stock._tag === "Staple" ? "spices" : "pantry")

const changed = (working: Working, fields: PantryFields): Working => ({ ...working, fields: Option.some(fields) })

const removed = (working: Working, shortBy: Option.Option<PantryAmount>): Working => ({
  ...working,
  fields: Option.none(),
  shortBy
})

/** The stock of a clear match after more of it is put in. */
const plus = (held: PantryStock, more: PantryStock, name: string): Planned<PantryStock> => {
  if (held._tag === "Staple" || more._tag === "Staple") {
    return Result.succeed(more)
  }
  return Result.map(amountOf(held.amount.quantity + more.amount.quantity, held.amount.unit, name), (amount) =>
    PantryStock.cases.Measured.make({ amount })
  )
}

const usePart = (itemId: PantryItemId, working: Working, fields: PantryFields, amount: Amount): Planned<Working> => {
  const held = fields.stock
  const mismatch = (unit: Unit) =>
    new PantryUnitMismatch({
      itemId,
      itemName: fields.name,
      unit,
      itemUnit: held._tag === "Staple" ? Option.none() : Option.some(held.amount.unit)
    })
  if (held._tag === "Staple") {
    return Result.fail(mismatch(amount.unit))
  }
  return Result.flatMap(inPantryUnits(amount, fields.name), (used): Planned<Working> => {
    if (dimensionOf(used.unit) !== dimensionOf(held.amount.unit)) {
      return Result.fail(mismatch(used.unit))
    }
    const left = thousandths(held.amount.quantity - used.quantity)
    if (left > 0) {
      const stock = PantryStock.cases.Measured.make({
        amount: { quantity: PositiveQuantity.make(left), unit: held.amount.unit }
      })
      return Result.succeed(changed(working, { ...fields, stock }))
    }
    const shortBy = left < 0 ? Option.some({ ...used, quantity: PositiveQuantity.make(-left) }) : Option.none()
    return Result.succeed(removed(working, shortBy))
  })
}

const useUp = (working: Working, fields: PantryFields): Working =>
  fields.stock._tag === "Staple"
    ? changed(working, { ...fields, stock: PantryStock.cases.Staple.make({ level: "out" }) })
    : removed(working, Option.none())

/** A part given replaces the one there was. */
const part = <A>(given: A | undefined, before: Option.Option<A>): Option.Option<A> =>
  given === undefined ? before : Option.some(given)

/** The details after a writer gave some of them. */
const detailed = (before: Option.Option<HomeMade>, given: HomeMadeInput, writer: RecipeOrigin): HomeMade => {
  const description = part(
    given.description,
    Option.flatMap(before, (value) => value.description)
  )
  const howToUse = part(
    given.howToUse,
    Option.flatMap(before, (value) => value.howToUse)
  )
  const kept =
    (given.description === undefined && Option.isSome(description)) ||
    (given.howToUse === undefined && Option.isSome(howToUse))
  const origin =
    given.description !== undefined || given.howToUse !== undefined
      ? mixedOrigin(writer, ...(kept ? Option.toArray(Option.map(before, (value) => value.origin)) : []))
      : Option.match(before, { onNone: () => writer, onSome: (value) => value.origin })
  return {
    description,
    madeOn: part(
      given.madeOn,
      Option.flatMap(before, (value) => value.madeOn)
    ),
    bestBefore: part(
      given.bestBefore,
      Option.flatMap(before, (value) => value.bestBefore)
    ),
    howToUse,
    recipeId: part(
      given.recipeId,
      Option.flatMap(before, (value) => value.recipeId)
    ),
    origin
  }
}

const detailsAfter = (
  before: Option.Option<HomeMade>,
  given: HomeMadeInput | null | undefined,
  writer: RecipeOrigin
): Option.Option<HomeMade> => {
  if (given === undefined) {
    return before
  }
  return given === null ? Option.none() : Option.some(detailed(before, given, writer))
}

const set = (
  working: Working,
  fields: PantryFields,
  change: ChangeOf<"Set">,
  writer: RecipeOrigin
): Planned<Working> => {
  const name = change.name ?? fields.name
  const stock = change.stock === undefined ? Result.succeed(fields.stock) : inPantryStock(change.stock, name)
  const homeMade = detailsAfter(fields.homeMade, change.homeMade, writer)
  return Result.map(stock, (next) =>
    changed(working, { name, place: change.place ?? fields.place, stock: next, homeMade })
  )
}

const sameStock = (left: PantryStock, right: PantryStock): boolean => {
  if (left._tag === "Staple") {
    return right._tag === "Staple" && left.level === right.level
  }
  return (
    right._tag === "Measured" &&
    left.amount.unit === right.amount.unit &&
    left.amount.quantity === right.amount.quantity
  )
}

const sameDetails = Schema.toEquivalence(Schema.toType(Schema.OptionFromNullOr(HomeMade)))

const writeOf = ({ before, fields, shortBy }: Working): Option.Option<PantryWrite> => {
  if (Option.isNone(before)) {
    return Option.map(fields, (created) => PantryWrite.Create({ fields: created }))
  }
  const item = before.value
  return Option.match(fields, {
    onNone: () => Option.some(PantryWrite.Remove({ before: item, shortBy })),
    onSome: (next) =>
      next.name === item.name &&
      next.place === item.place &&
      sameStock(next.stock, item.stock) &&
      sameDetails(next.homeMade, item.homeMade)
        ? Option.none()
        : Option.some(PantryWrite.Update({ before: item, fields: next }))
  })
}

/**
 * What a list of changes does to a Pantry, all of it or a refusal. `current` is every item, oldest
 * first, since of two clear matches an `Add` takes the one in the given place, or else the older.
 * Changes apply in order, each item ends in at most one write, and an item that ends as it began
 * has none. Writes come in the order their items were first touched. `writer` is who states the
 * changes; left out, their words count as outside ones.
 */
export const planPantry = (
  current: readonly PantryItem[],
  changes: readonly PantryChange[],
  writer: RecipeOrigin = "outside"
): Result.Result<readonly PantryWrite[], PantryRefusal> => {
  // Keyed by item id, and by position in `changes` for an item this list creates.
  const pantry = new Map<string, Working>(
    current.map((item) => [item.id, { before: Option.some(item), fields: Option.some(item), shortBy: Option.none() }])
  )
  const touched = new Set<string>()
  const put = (key: string, working: Working) => {
    pantry.set(key, working)
    touched.add(key)
  }

  /** The key of the item an `Add` goes into, among those that are still there. */
  const clearMatch = (name: string, stock: PantryStock, place: Option.Option<PantryPlace>) => {
    const matches = [...pantry].flatMap(([key, working]) =>
      Option.toArray(working.fields)
        .filter((fields) => Option.isNone(fields.homeMade) && matchStock(name, stock, fields) === "clear")
        .map((fields) => ({ key, working, fields }))
    )
    const inPlace = matches.find((match) => Option.contains(place, match.fields.place))
    return Option.fromNullishOr(inPlace ?? matches[0])
  }

  const addOne = (change: ChangeOf<"Add">, index: number): Planned<void> =>
    Result.flatMap(inPantryStock(change.stock, change.name), (stock): Planned<void> => {
      const homeMade = detailsAfter(Option.none(), change.homeMade, writer)
      const match =
        change.separate === true || Option.isSome(homeMade)
          ? Option.none()
          : clearMatch(change.name, stock, Option.fromNullishOr(change.place))
      if (Option.isNone(match)) {
        const fields = { name: capitalized(change.name), place: change.place ?? defaultPlace(stock), stock, homeMade }
        put(`new:${String(index)}`, { before: Option.none(), fields: Option.some(fields), shortBy: Option.none() })
        return Result.succeed(undefined)
      }
      const { key, working, fields } = match.value
      return Result.map(plus(fields.stock, stock, fields.name), (next) => {
        put(key, changed(working, { ...fields, stock: next }))
      })
    })

  const changeOne = (change: ChangeOf<"Use" | "Set" | "Remove">): Planned<void> => {
    const working = pantry.get(change.itemId)
    if (working === undefined || Option.isNone(working.before) || Option.isNone(working.fields)) {
      return Result.fail(new PantryItemNotFound({ itemId: change.itemId }))
    }
    const version = working.before.value.version
    if (version !== change.version) {
      return Result.fail(new RevisionConflict({ kind: "PantryItem", current: version }))
    }
    const fields = working.fields.value
    const next = (): Planned<Working> => {
      switch (change._tag) {
        case "Use":
          return change.used._tag === "All"
            ? Result.succeed(useUp(working, fields))
            : usePart(change.itemId, working, fields, change.used.amount)
        case "Set":
          return set(working, fields, change, writer)
        case "Remove":
          return Result.succeed(removed(working, Option.none()))
      }
    }
    return Result.map(next(), (result) => {
      put(change.itemId, result)
    })
  }

  for (const [index, change] of changes.entries()) {
    const applied = change._tag === "Add" ? addOne(change, index) : changeOne(change)
    if (Result.isFailure(applied)) {
      return Result.fail(applied.failure)
    }
  }
  const count = [...pantry.values()].filter((working) => Option.isSome(working.fields)).length
  if (count > maxPantryItems && count > current.length) {
    return Result.fail(new PantryFull())
  }
  return Result.succeed(
    [...touched].flatMap((key) =>
      Option.toArray(Option.flatMap(Option.fromNullishOr(pantry.get(key)), (working) => writeOf(working)))
    )
  )
}

const collator = new Intl.Collator("uk")

/** The Pantry as it is listed: by place, then by name, in the alphabet of either language. */
export const sortPantry = (items: readonly PantryItem[]): readonly PantryItem[] =>
  [...items].sort(
    (left, right) =>
      PantryPlace.literals.indexOf(left.place) - PantryPlace.literals.indexOf(right.place) ||
      collator.compare(left.name, right.name)
  )
