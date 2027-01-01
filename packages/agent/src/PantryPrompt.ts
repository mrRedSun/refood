import { type PantryItem, PantryPlace, pantryLineText } from "@refood/domain"
import { quote } from "./Quoting.ts"

/** The most items the chef is told of with every message. */
export const maxListedItems = 120

/** What the Household has at home, as the chef is told it. Names are written by others, so quoted. */
export const pantryBlock = (items: readonly PantryItem[]): string => {
  if (items.length === 0) {
    return "## The Pantry\nThe Pantry is empty."
  }
  const listed = items.slice(0, maxListedItems)
  const byPlace = Object.fromEntries(
    PantryPlace.literals.map((place) => [place, listed.filter((item) => item.place === place).map(pantryLineText)])
  )
  const more = items.length - listed.length
  const rest = more === 0 ? "" : `\n${String(more)} more items are not listed here; get_pantry has them all.`
  return `## The Pantry\nWhat the Household has at home now, by place.\n${quote(byPlace)}${rest}`
}
