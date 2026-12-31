import type {
  CartDiff,
  CartLine,
  ItemMatch,
  ShoppingListItem,
  ShoppingListItemId,
  SilpoProductId
} from "@refood/domain"
import { Option } from "effect"
import type { ProductCandidate } from "../../api/planApi.ts"

/** Ticks the Member made that the api has not answered yet, shown at once. */
export type PendingTicks = ReadonlyMap<ShoppingListItemId, boolean>

export const withPendingTicks = (
  items: readonly ShoppingListItem[],
  pending: PendingTicks
): readonly ShoppingListItem[] => items.map((item) => ({ ...item, checked: pending.get(item.id) ?? item.checked }))

/** Products the Member picked over the suggested one. */
export type Choices = ReadonlyMap<ShoppingListItemId, SilpoProductId>

export interface Matched {
  readonly item: ShoppingListItem
  readonly match: ItemMatch
  /** The product that would be added: the Member's pick, else the suggestion. */
  readonly product: Option.Option<ProductCandidate>
  readonly quantity: number
  /** Whether it stands in for Silpo's first result. */
  readonly substituted: boolean
}

/** Each line still to buy with what Silpo offers for it. */
export const matchedItems = (
  items: readonly ShoppingListItem[],
  matches: readonly ItemMatch[],
  choices: Choices
): readonly Matched[] =>
  items.flatMap((item): Matched[] => {
    const match = matches.find((candidate) => candidate.itemId === item.id)
    if (item.checked || match === undefined) return []
    const suggestion = Option.getOrUndefined(match.suggestion)
    const offered = (id: SilpoProductId | undefined) => match.candidates.find((candidate) => candidate.productId === id)
    // A pick Silpo no longer offers falls back to the suggestion.
    const product = offered(choices.get(item.id)) ?? offered(suggestion?.productId)
    return [
      {
        item,
        match,
        product: Option.fromUndefinedOr(product),
        // Silpo's count is for the pack it suggested. Another product's pack can be any size.
        quantity:
          product !== undefined && product.productId === suggestion?.productId
            ? suggestion.quantity
            : (product?.step ?? 1),
        substituted: product !== undefined && product.productId !== match.candidates[0]?.productId
      }
    ]
  })

/** What to put in the cart: one line per matched item with a product. */
export const cartLines = (matched: readonly Matched[]): readonly CartLine[] =>
  matched.flatMap((entry) =>
    Option.toArray(entry.product).map((product) => ({
      itemId: entry.item.id,
      productId: product.productId,
      quantity: entry.quantity,
      ...(typeof product.companyId === "string" && product.companyId.length > 0
        ? { companyId: product.companyId }
        : {}),
      ...(typeof product.branchId === "string" && product.branchId.length > 0 ? { branchId: product.branchId } : {})
    }))
  )

export const estimatedTotal = (matched: readonly Matched[]): number =>
  matched.reduce(
    (sum, entry) =>
      sum + Option.match(entry.product, { onNone: () => 0, onSome: ({ price }) => price * entry.quantity }),
    0
  )

export interface DiffLine {
  readonly productId: SilpoProductId
  readonly product: Option.Option<ProductCandidate>
  readonly from: number
  readonly to: number
}

/** A cart diff with the names and prices the matches know. */
export const diffLines = (diff: CartDiff, matches: readonly ItemMatch[]): readonly DiffLine[] => {
  const products = new Map(matches.flatMap((match) => match.candidates).map((product) => [product.productId, product]))
  return diff.map((change) => ({ ...change, product: Option.fromUndefinedOr(products.get(change.productId)) }))
}
