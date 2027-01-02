import {
  clipText,
  heldLineText,
  type Hold,
  type IsoDate,
  type Locale,
  mondayOf,
  type PantryItem,
  pantryLineText,
  PantryPlace,
  type Reservation,
  reservedText,
  unmarkedMeals
} from "@refood/domain"
import { quote } from "./Quoting.ts"

/** The most items the chef is told of with every message. */
export const maxListedItems = 120

/** What the Household has at home, as the chef is told it. Names are written by others, so quoted. */
export const pantryBlock = (items: readonly PantryItem[], held: readonly Reservation[]): string => {
  if (items.length === 0) {
    return "## The Pantry\nThe Pantry is empty."
  }
  const listed = items.slice(0, maxListedItems)
  const byPlace = Object.fromEntries(
    PantryPlace.literals.map((place) => [
      place,
      listed.filter((item) => item.place === place).map((item) => heldLineText(item, held))
    ])
  )
  const aside = held.length === 0 ? "" : " What is reserved is for a planned meal: do not offer it to another."
  const more = items.length - listed.length
  const rest = more === 0 ? "" : `\n${String(more)} more items are not listed here; get_pantry has them all.`
  return `## The Pantry\nWhat the Household has at home now, by place.${aside}\n${quote(byPlace)}${rest}`
}

/**
 * The meals of past days that still hold food, since nobody said whether they were eaten. Empty when
 * there are none, so that only a Household with such meals reads of them.
 */
export const unmarkedMealsBlock = (items: readonly PantryItem[], held: readonly Hold[], today: IsoDate): string => {
  const meals = unmarkedMeals(held, today).flatMap(({ date, reserved, slotId }) => {
    const holds = items.flatMap((item) => {
      const amount = reservedText(item.id, reserved)
      return amount === undefined ? [] : [{ name: pantryLineText(item).name, amount }]
    })
    return holds.length === 0 ? [] : [{ date, weekStart: mondayOf(date), slotId, holds }]
  })
  return meals.length === 0
    ? ""
    : `## Past meals nobody marked
These meals were probably eaten, but their food is still listed above and reserved. Don't count on it, and don't give it to another meal, until a Member has said. Ask about it in one sentence when you plan or when the request touches this food, and leave it otherwise. Then call mark_meal_slot: \`eaten\` true when it was eaten; when it was not, \`reserve\` [] to free the food.
${quote(meals)}`
}

const quoted = (names: readonly string[]): string => names.map((name) => JSON.stringify(name)).join(", ")

/** What the model reads when it writes a recorded food again (`rewrittenPantryFoods`). */
export const alreadyRecorded = (names: readonly string[]): string =>
  `Refused: an earlier call already recorded ${quoted(names)}, and a recorded food is not changed again. Nothing in this call was changed. Send only what is not recorded yet; if that is nothing, you are done.`

/** What the model reads when a later call changes a food the Member did not speak of (`namesFood`). */
export const notNamed = (names: readonly string[]): string =>
  `Refused: the Member's message does not name ${quoted(names)}. Nothing in this call was changed. Send only a food the message names that is not recorded yet; if there is none, write nothing and stop.`

/** The most parts of a message quoted back, and the most of each. */
const maxParts = 5
const clippedParts = (parts: readonly string[], length: number): readonly string[] =>
  parts.slice(0, maxParts).map((part) => clipText(part, length, { measure: "graphemes", ellipsis: "…" }))

/**
 * What stands under the result of a call that wrote, where a small model reads it last: it is what
 * gets a food left out recorded, and nothing else. `left` are the parts of the message that name
 * nothing recorded (`leftOutParts`).
 */
export const recordedNote = (names: readonly string[], left: readonly string[]): string => {
  const recorded = `\n\nRecorded so far: ${quoted(names)}.`
  return left.length === 0
    ? `${recorded} Compare this with the Member's message. If the message names a food that is not in this list, send only that food. Otherwise write nothing and stop.`
    : `${recorded} Nothing is recorded yet for these parts of the Member's message: ${quoted(clippedParts(left, 200))}. If a part speaks of a food, send only that food, or say in one short sentence why not. Otherwise write nothing and stop.`
}

/** What the Member is told of parts still left out, when the chef said nothing itself. */
export const notRecorded = (parts: readonly string[], locale: Locale): string => {
  const said = clippedParts(parts, 80)
  return locale === "uk"
    ? `Не записано: ${said.map((part) => `«${part}»`).join(", ")}.`
    : `Not recorded: ${said.map((part) => `“${part}”`).join(", ")}.`
}

/** The log line of a call these two refuse, which the Pantry evaluation counts. */
export const refusedAgainLog = "A Pantry call was refused after a recorded one"
