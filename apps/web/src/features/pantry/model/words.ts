import type { Locale, PantryItem, PantryItemChange, PantryStock } from "@refood/domain"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { displayAmount } from "./stock.ts"

// How the Pantry is written in the Member's language.

interface Words {
  readonly locale: Locale
  readonly t: Dictionary
}

/** A quantity to three decimals, so that 1,005 kg is not read as 1,01 kg. */
export const formatQuantity = (locale: Locale, value: number): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(value)

/** "1,5 kg", "10 pcs", or a staple's level. */
export const stockText = ({ locale, t }: Words, stock: PantryStock): string => {
  if (stock._tag === "Staple") return t.pantry.levels[stock.level]
  const { quantity, unit } = displayAmount(stock.amount)
  return `${formatQuantity(locale, quantity)} ${t.shopping.units[unit]}`
}

/** An item's stock and place, as a conflict says what it is now. */
export const itemText = (words: Words, item: PantryItem): string =>
  `${stockText(words, item.stock)}, ${words.t.pantry.places[item.place].toLowerCase()}`

const changeText = (words: Words, change: PantryItemChange): string => {
  const { pantry } = words.t
  switch (change._tag) {
    case "Added":
      return pantry.added(change.after.name, stockText(words, change.after.stock))
    case "Removed":
      return pantry.removed(change.before.name)
    case "Changed": {
      const { before, after } = change
      const [was, is] = [stockText(words, before.stock), stockText(words, after.stock)]
      if (was !== is) return pantry.amountChanged(after.name, was, is)
      return before.name === after.name
        ? pantry.moved(after.name, pantry.places[after.place].toLowerCase())
        : pantry.renamed(before.name, after.name)
    }
  }
}

/** How many changes a notice names before it counts the rest. */
const named = 2

/** What a list of changes did, in one notice. */
export const changesText = (words: Words, changed: readonly PantryItemChange[]): string => {
  const first = changed.slice(0, named).map((change) => changeText(words, change))
  const rest = changed.length - first.length
  return [...first, ...(rest > 0 ? [words.t.pantry.andMore(rest)] : [])].join("; ")
}
