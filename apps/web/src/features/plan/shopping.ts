import {
  type CartDiff,
  type CartLine,
  type ItemMatch,
  productQuantities,
  type ShoppingListItem,
  type ShoppingListItemId,
  type SilpoProductId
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

/** What becomes of one line in the cart. */
export type Choice =
  /** No product: the Member can pick one if any is offered. */
  | { readonly _tag: "Unchosen" }
  /** The line that carries the quantity of its product, covering every line that chose it. */
  | { readonly _tag: "Counted"; readonly product: ProductCandidate; readonly quantity: number }
  /** The same product as an earlier line, whose quantity includes this line's amount. */
  | { readonly _tag: "CountedWith"; readonly product: ProductCandidate; readonly name: string }

export interface Matched {
  readonly item: ShoppingListItem
  readonly match: ItemMatch
  /** The Member's pick, else the suggestion. */
  readonly choice: Choice
  /** Whether it stands in for the first candidate. */
  readonly substituted: boolean
}

const chosenProduct = (match: ItemMatch, choices: Choices): Option.Option<ProductCandidate> => {
  const offered = (id: SilpoProductId | undefined) => match.candidates.find((candidate) => candidate.productId === id)
  const suggested = Option.getOrUndefined(match.suggestion)?.productId
  // A pick Silpo no longer offers falls back to the suggestion.
  return Option.fromUndefinedOr(offered(choices.get(match.itemId)) ?? offered(suggested))
}

/** Each line still to buy with what Silpo offers for it. */
export const matchedItems = (
  items: readonly ShoppingListItem[],
  matches: readonly ItemMatch[],
  choices: Choices
): readonly Matched[] => {
  const lines = items.flatMap((item) => {
    const match = matches.find((candidate) => candidate.itemId === item.id)
    return item.checked || match === undefined ? [] : [{ item, match, product: chosenProduct(match, choices) }]
  })
  const quantities = productQuantities(
    lines.flatMap(({ item, match, product }) =>
      Option.toArray(product).map((chosen) => ({
        product: chosen,
        amount: item.amount,
        gramsPerPiece: match.gramsPerPiece
      }))
    )
  )
  return lines.map(({ item, match, product }): Matched => {
    if (Option.isNone(product)) return { item, match, choice: { _tag: "Unchosen" }, substituted: false }
    const chosen = product.value
    const substituted = chosen.productId !== match.candidates[0]?.productId
    const sharing = lines.filter((line) => Option.getOrUndefined(line.product)?.productId === chosen.productId)
    const first = sharing[0]?.item
    if (first !== undefined && first.id !== item.id) {
      return { item, match, choice: { _tag: "CountedWith", product: chosen, name: first.name }, substituted }
    }
    const suggestion = Option.getOrUndefined(match.suggestion)
    const quantity =
      // The api's own count for one line. Lines that share a product are counted together.
      sharing.length === 1 && suggestion?.productId === chosen.productId
        ? suggestion.quantity
        : (quantities.get(chosen.productId) ?? 1)
    return { item, match, choice: { _tag: "Counted", product: chosen, quantity }, substituted }
  })
}

/** What to put in the cart: one line per product. */
export const cartLines = (matched: readonly Matched[]): readonly CartLine[] =>
  matched.flatMap(({ choice, item }) => {
    if (choice._tag !== "Counted") return []
    const { product, quantity } = choice
    return [
      {
        itemId: item.id,
        productId: product.productId,
        quantity,
        ...(typeof product.companyId === "string" && product.companyId.length > 0
          ? { companyId: product.companyId }
          : {}),
        ...(typeof product.branchId === "string" && product.branchId.length > 0 ? { branchId: product.branchId } : {})
      }
    ]
  })

export const estimatedTotal = (matched: readonly Matched[]): number =>
  matched.reduce((sum, { choice }) => sum + (choice._tag === "Counted" ? choice.product.price * choice.quantity : 0), 0)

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
