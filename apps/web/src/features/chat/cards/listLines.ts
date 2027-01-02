import type { ShoppingList, ShoppingListItem, ShoppingListItemId, ToolCard } from "@refood/domain"
import { Option } from "effect"
import type { CurrentList } from "../../plan/ShoppingListStore.tsx"
import type { PendingTicks } from "../../plan/model/shopping.ts"

type Card = Extract<ToolCard, { readonly _tag: "ShoppingList" }>

/** How the list on the api stands to the one a card carries. */
export type Standing =
  | { readonly _tag: "Reading" }
  | { readonly _tag: "Failed" }
  /** Another list, or none, has taken its place. */
  | { readonly _tag: "Replaced" }
  | { readonly _tag: "Current"; readonly list: ShoppingList }

export const standingOf = (listId: Card["listId"], current: CurrentList): Standing => {
  switch (current._tag) {
    case "Loading":
      return { _tag: "Reading" }
    case "Failed":
      return { _tag: "Failed" }
    case "Ready":
      return Option.match(
        Option.filter(current.value, (list) => list.id === listId),
        {
          onNone: () => ({ _tag: "Replaced" }),
          onSome: (list) => ({ _tag: "Current", list })
        }
      )
  }
}

export interface Line {
  readonly item: ShoppingListItem
  readonly checked: boolean
  readonly state: "ticking" | "waiting" | "removed"
}

/**
 * The card's own lines, in its order and words, with the ticks as they are now. A line the list no
 * longer has, or a list not read, shows what the card carried and takes no tick.
 */
export const listLines = (card: Card, standing: Standing, pending: PendingTicks): readonly Line[] => {
  const live = new Map<ShoppingListItemId, ShoppingListItem>(
    standing._tag === "Current" ? standing.list.items.map((item) => [item.id, item]) : []
  )
  return card.items.map((item) => {
    const found = live.get(item.id)
    if (found === undefined) {
      return { item, checked: item.checked, state: standing._tag === "Current" ? "removed" : "waiting" }
    }
    return { item, checked: pending.get(item.id) ?? found.checked, state: "ticking" }
  })
}
