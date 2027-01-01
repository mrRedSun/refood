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

const quoted = (names: readonly string[]): string => names.map((name) => JSON.stringify(name)).join(", ")

/** What the model reads when it writes a recorded food again (`rewrittenPantryFoods`). */
export const alreadyRecorded = (names: readonly string[]): string =>
  `Refused: an earlier call already recorded ${quoted(names)}, and a recorded food is not changed again. Nothing in this call was changed. Send only what is not recorded yet; if that is nothing, you are done.`

/** What the model reads when a later call could be an `Add` or a `Use` (`sayableByAddOrUse`). */
export const onlyAddOrUse = (names: readonly string[]): string =>
  `Refused: after a recorded call, ${quoted(names)} may only be added, or used, with "all" for what ran out. Nothing in this call was changed. Send only what the Member's message says that is not recorded yet; if that is nothing, you are done.`

/** The log line of a call these two refuse, which the Pantry evaluation counts. */
export const refusedAgainLog = "A Pantry call was refused after a recorded one"
