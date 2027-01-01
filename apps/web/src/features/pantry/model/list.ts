import { type PantryItem, pantryNameKey, PantryPlace } from "@refood/domain"

export interface PlaceGroup {
  readonly place: PantryPlace
  readonly items: readonly PantryItem[]
}

/** Every place, in its order, with its items in the order given. */
export const groupByPlace = (items: readonly PantryItem[]): readonly PlaceGroup[] =>
  PantryPlace.literals.map((place) => ({ place, items: items.filter((item) => item.place === place) }))

/** The items whose name holds what was typed, whatever its case or spacing. */
export const searchItems = (items: readonly PantryItem[], query: string): readonly PantryItem[] => {
  const wanted = query.trim() === "" ? "" : pantryNameKey(query)
  return items.filter((item) => pantryNameKey(item.name).includes(wanted))
}
