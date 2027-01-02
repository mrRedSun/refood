import { Option, Schema } from "effect"
import { PantryItemId } from "./Ids.ts"
import {
  matchNames,
  maxPantryItems,
  PantryAmount,
  PantryChange,
  type PantryItem,
  PantryPlace,
  PantryStock,
  type StapleLevel
} from "./Pantry.ts"
import { FoodName } from "./PantryNames.ts"

// What a photo of food says, and how it compares with the Pantry. The chef reads the photo and only
// proposes; the comparison here is what the card shows, and what is written is what the Member ticked
// on it. A proposal can name food and amounts, and has no way to say that something is to be removed.

/** What is in a photo: food as it is kept at home, or food just bought. */
export const PhotoShows = Schema.Literals(["home", "groceries", "receipt"])
export type PhotoShows = typeof PhotoShows.Type

/**
 * What the amounts on a photo mean: they are what there is now, and replace the Pantry's, or they came
 * on top, and are added to it.
 */
export const PhotoMeaning = Schema.Literals(["replace", "add"])
export type PhotoMeaning = typeof PhotoMeaning.Type

export const meaningOf = (shows: PhotoShows): PhotoMeaning => (shows === "home" ? "replace" : "add")

/** The most foods one card lists. */
export const maxSeenFoods = 60

/** One food as the chef saw it. `amount` is none unless it could be seen or read in the photo. */
export const SeenFood = Schema.Struct({
  name: FoodName,
  amount: Schema.OptionFromNullOr(PantryAmount),
  place: PantryPlace,
  sure: Schema.Boolean
})
export type SeenFood = typeof SeenFood.Type

/**
 * What the chef proposes from one message's photos. `places` are the places at home that the photos
 * show, and is empty for groceries and receipts.
 */
export const PantryPhotoProposal = Schema.Struct({
  shows: PhotoShows,
  places: Schema.Array(PantryPlace),
  foods: Schema.Array(SeenFood).check(Schema.isMaxLength(maxSeenFoods))
})
export type PantryPhotoProposal = typeof PantryPhotoProposal.Type

const moreOf = (first: SeenFood, second: SeenFood): SeenFood["amount"] => {
  if (Option.isNone(first.amount)) return second.amount
  if (Option.isNone(second.amount)) return first.amount
  const [held, other] = [first.amount.value, second.amount.value]
  return held.unit === other.unit && other.quantity > held.quantity ? second.amount : first.amount
}

/**
 * Each food once for each place it is in: two photos of the same shelf show the same jar, so the
 * larger of two amounts stands rather than their sum.
 */
export const mergeSeenFoods = (foods: readonly SeenFood[]): readonly SeenFood[] =>
  foods
    .reduce<readonly SeenFood[]>((kept, food) => {
      const at = kept.findIndex((other) => other.place === food.place && matchNames(other.name, food.name) === "same")
      const other = kept[at]
      if (other === undefined) return [...kept, food]
      return kept.with(at, { ...other, amount: moreOf(other, food), sure: other.sure || food.sure })
    }, [])
    .slice(0, maxSeenFoods)

/** One proposal of several, for the photos of one message: the later one says what they show. */
export const mergeProposals = (first: PantryPhotoProposal, second: PantryPhotoProposal): PantryPhotoProposal => ({
  shows: second.shows,
  places: PantryPlace.literals.filter((place) => first.places.includes(place) || second.places.includes(place)),
  foods: mergeSeenFoods([...first.foods, ...second.foods])
})

/** A food as the card now has it, after whatever the Member corrected. */
export const ReviewedFood = Schema.Struct({
  name: FoodName,
  amount: Schema.OptionFromNullOr(PantryAmount),
  place: PantryPlace,
  /** The Member chose the place. Without that, a food already listed stays where the Pantry has it. */
  moved: Schema.Boolean
})
export type ReviewedFood = typeof ReviewedFood.Type

/** How one food of a proposal stands to the Pantry. */
export type PhotoComparedLine =
  /** Not listed yet. `otherwise` is an item of the same name that is measured in another unit. */
  | {
      readonly _tag: "New"
      readonly stock: PantryStock
      readonly place: PantryPlace
      readonly otherwise: Option.Option<PantryItem>
    }
  | { readonly _tag: "Changed"; readonly item: PantryItem; readonly stock: PantryStock; readonly place: PantryPlace }
  | { readonly _tag: "Same"; readonly item: PantryItem }

export interface PhotoComparison {
  /** One line for each food, in the order of the foods. */
  readonly lines: readonly PhotoComparedLine[]
  /** What is listed in a place the photos show and was not seen there. It stays unless marked gone. */
  readonly notSeen: readonly PantryItem[]
}

/** Whether an amount on a photo counts the same thing an item holds. A staple takes any. */
const comparable = (food: ReviewedFood, item: PantryItem): boolean =>
  item.stock._tag === "Staple" || Option.isNone(food.amount) || item.stock.amount.unit === food.amount.value.unit

/** Whether what a photo shows can be this item. Food bought is never food made at home. */
const canBe = (item: PantryItem, meaning: PhotoMeaning): boolean =>
  meaning === "replace" || Option.isNone(item.homeMade)

/**
 * Which item each food is. An item is one food's: the pairs that share a place come first, then those
 * that share a unit. Adding cannot put pieces onto grams, so there a food in another unit is not that
 * item, while a replaced amount may change its unit.
 */
const pairs = (
  items: readonly PantryItem[],
  foods: readonly ReviewedFood[],
  meaning: PhotoMeaning
): ReadonlyMap<number, PantryItem> => {
  const candidates = foods
    .flatMap((food, line) =>
      items.flatMap((item, order) => {
        if (matchNames(food.name, item.name) !== "same" || !canBe(item, meaning)) return []
        const fits = comparable(food, item)
        if (meaning === "add" && !fits) return []
        return [{ line, item, order, score: (item.place === food.place ? 0 : 2) + (fits ? 0 : 1) }]
      })
    )
    .sort((left, right) => left.score - right.score || left.line - right.line || left.order - right.order)
  const taken = new Set<PantryItemId>()
  const found = new Map<number, PantryItem>()
  for (const { line, item } of candidates) {
    if (found.has(line) || taken.has(item.id)) continue
    found.set(line, item)
    taken.add(item.id)
  }
  return found
}

const measured = (amount: PantryAmount): PantryStock => PantryStock.cases.Measured.make({ amount })
const staple = (level: StapleLevel): PantryStock => PantryStock.cases.Staple.make({ level })

/** Two amounts of one unit together, to thousandths as the Pantry keeps them. */
const together = (held: PantryAmount, more: PantryAmount): PantryAmount =>
  Option.getOrElse(
    Schema.decodeUnknownOption(PantryAmount)({
      quantity: Math.round((held.quantity + more.quantity) * 1000) / 1000,
      unit: held.unit
    }),
    () => held
  )

/** The stock a listed item would have after the photo. */
const stockAfter = (item: PantryItem, food: ReviewedFood, meaning: PhotoMeaning): PantryStock => {
  const held = item.stock
  if (held._tag === "Staple") {
    // Seeing a jar that runs low does not refill it; buying does.
    return meaning === "add" || held.level === "out" ? staple("onHand") : held
  }
  return Option.match(food.amount, {
    // No amount was seen, so the Pantry's stands: none is made up.
    onNone: () => held,
    onSome: (amount) => measured(meaning === "add" ? together(held.amount, amount) : amount)
  })
}

const sameStock = (left: PantryStock, right: PantryStock): boolean =>
  left._tag === "Staple"
    ? right._tag === "Staple" && left.level === right.level
    : right._tag === "Measured" &&
      left.amount.unit === right.amount.unit &&
      left.amount.quantity === right.amount.quantity

/** How the foods of a proposal stand to the Pantry as it is. */
export const comparePantry = (
  items: readonly PantryItem[],
  foods: readonly ReviewedFood[],
  meaning: PhotoMeaning,
  places: readonly PantryPlace[]
): PhotoComparison => {
  const found = pairs(items, foods, meaning)
  const lines = foods.map((food, index): PhotoComparedLine => {
    const item = found.get(index)
    if (item === undefined) {
      return {
        _tag: "New",
        // Food without an amount is kept as the Pantry keeps such food.
        stock: Option.match(food.amount, { onNone: () => staple("onHand"), onSome: measured }),
        place: food.place,
        otherwise: Option.fromUndefinedOr(
          items.find((other) => matchNames(food.name, other.name) === "same" && canBe(other, meaning))
        )
      }
    }
    const place = food.moved ? food.place : item.place
    const stock = stockAfter(item, food, meaning)
    return place === item.place && sameStock(stock, item.stock)
      ? { _tag: "Same", item }
      : { _tag: "Changed", item, stock, place }
  })
  // Only photos of what is at home say anything about what is missing.
  const notSeen =
    meaning === "add"
      ? []
      : items.filter(
          (item) =>
            places.includes(item.place) &&
            !(item.stock._tag === "Staple" && item.stock.level === "out") &&
            !foods.some((food) => matchNames(food.name, item.name) === "same")
        )
  return { lines, notSeen }
}

/** What a Member ticked on a card: which lines to apply, and which items not seen are gone. */
export interface PhotoTicks {
  readonly ticked: ReadonlySet<number>
  readonly gone: ReadonlySet<PantryItemId>
}

/** What a comparison writes for what was ticked, as the changes `planPantry` takes. */
export const pantryPhotoChanges = (
  comparison: PhotoComparison,
  foods: readonly ReviewedFood[],
  { ticked, gone }: PhotoTicks
): readonly PantryChange[] => {
  const kept = comparison.lines.flatMap((line, index): readonly PantryChange[] => {
    const food = foods[index]
    if (food === undefined || !ticked.has(index)) return []
    switch (line._tag) {
      case "Same":
        return []
      case "New":
        // The card says new, so an item is made, even beside one of that name in another place.
        return [PantryChange.cases.Add.make({ name: food.name, stock: line.stock, place: line.place, separate: true })]
      case "Changed":
        return [
          PantryChange.cases.Set.make({
            itemId: line.item.id,
            version: line.item.version,
            ...(sameStock(line.stock, line.item.stock) ? {} : { stock: line.stock }),
            ...(line.place === line.item.place ? {} : { place: line.place })
          })
        ]
    }
  })
  const removed = comparison.notSeen
    .filter((item) => gone.has(item.id))
    .map((item) => PantryChange.cases.Use.make({ itemId: item.id, version: item.version, used: { _tag: "All" } }))
  return [...kept, ...removed]
}

/** No card of the Member's own chats with this id holds what a photo showed. */
export class PantryPhotoNotFound extends Schema.TaggedError<PantryPhotoNotFound>()(
  "PantryPhotoNotFound",
  {},
  { httpApiStatus: 404 }
) {}

/** A later photo of the chat has a card of its own, which stands in front of this one. */
export class PantryPhotoSuperseded extends Schema.TaggedError<PantryPhotoSuperseded>()(
  "PantryPhotoSuperseded",
  {},
  { httpApiStatus: 409 }
) {}

/** The Pantry is no longer what the card compared with, so nothing was written. */
export class PantryPhotoStale extends Schema.TaggedError<PantryPhotoStale>()(
  "PantryPhotoStale",
  {},
  { httpApiStatus: 409 }
) {}

/** A card as the Member taps it: what it shows, and the changes that were on the screen. */
export const PantryPhotoApplyRequest = Schema.Struct({
  meaning: PhotoMeaning,
  foods: Schema.Array(Schema.Struct({ ...ReviewedFood.fields, ticked: Schema.Boolean })).check(
    Schema.isMaxLength(maxSeenFoods)
  ),
  gone: Schema.Array(PantryItemId).check(Schema.isMaxLength(maxPantryItems)),
  /** Applied only if the Pantry as it is still comes to exactly these. */
  expected: Schema.Array(PantryChange).check(Schema.isMinLength(1), Schema.isMaxLength(maxSeenFoods + maxPantryItems))
})
export type PantryPhotoApplyRequest = typeof PantryPhotoApplyRequest.Type

const sameChanges = Schema.toEquivalence(Schema.Array(PantryChange))

/**
 * What a tap writes, decided on the Pantry as it is now. `stale` when that is no longer what the Member
 * was shown, so that nothing is written on a comparison they did not see.
 */
export const decidePhotoApply = (
  items: readonly PantryItem[],
  places: readonly PantryPlace[],
  request: PantryPhotoApplyRequest
): { readonly _tag: "Write"; readonly changes: readonly PantryChange[] } | { readonly _tag: "Stale" } => {
  const comparison = comparePantry(items, request.foods, request.meaning, places)
  const changes = pantryPhotoChanges(comparison, request.foods, {
    ticked: new Set(request.foods.flatMap((food, index) => (food.ticked ? [index] : []))),
    gone: new Set(request.gone)
  })
  return sameChanges(changes, request.expected) ? { _tag: "Write", changes } : { _tag: "Stale" }
}
