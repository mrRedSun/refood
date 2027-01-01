import { Option, Schema } from "effect"
import { SilpoProductId } from "./Cart.ts"
import type { ProductCandidate } from "./PlanningApi.ts"

// A cart change that waits for a Member's tap: what it would do to each product, what Silpo had said
// of that product, and what it would cost.

const Money = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

/**
 * Silpo's bundle price. `every`: one unit in each `count` costs `price`. `from`: from `count` units
 * on, every unit costs `price`. A type refood does not know changes no total.
 */
export const SpecialPrice = Schema.Struct({
  price: Money,
  count: Schema.Finite.check(Schema.isGreaterThan(0)),
  type: Schema.String
})
export type SpecialPrice = typeof SpecialPrice.Type

/** What Silpo had said of a product. What it did not say is absent, never guessed. */
export const ProductOffer = Schema.Struct({
  /** A weighed product is counted in kilograms and priced per kilogram. */
  weighted: Schema.Boolean,
  /** Per kilogram when `weighted`, else per pack or piece, in hryvnias. */
  price: Money,
  oldPrice: Schema.optionalKey(Money),
  specialPrices: Schema.optionalKey(Schema.Array(SpecialPrice)),
  /** The package label of a product sold by the pack. */
  size: Schema.optionalKey(Schema.String),
  inStock: Schema.Boolean,
  stock: Schema.optionalKey(Money),
  /** Silpo's address of the photo. A browser never loads it: the api serves its own copy. */
  image: Schema.optionalKey(Schema.String)
})
export type ProductOffer = typeof ProductOffer.Type

/** What a chat's product card says of a product, which holds no picture and no discount. */
export const offerOfCandidate = ({
  displayRatio,
  inStock,
  price,
  stock,
  weighted
}: ProductCandidate): ProductOffer => ({
  weighted: weighted === true,
  price,
  inStock,
  ...(stock === undefined ? {} : { stock }),
  ...(weighted === true || displayRatio === undefined || displayRatio === null ? {} : { size: displayRatio })
})

/** One product of a proposed change, as it was known when the change was proposed. */
export const ProposedProduct = Schema.Struct({
  productId: SilpoProductId,
  title: Schema.String,
  offer: Schema.optionalKey(ProductOffer),
  /** The quantity the cart held then; absent when the cart could not be read. */
  inCart: Schema.optionalKey(Money)
})
export type ProposedProduct = typeof ProposedProduct.Type

/** Kept with a proposal, so that a reload shows the Member what the proposal showed. */
export const CartPreview = Schema.Struct({ products: Schema.Array(ProposedProduct) })
export type CartPreview = typeof CartPreview.Type

/** What a proposed `silpo_sync_cart` call asks for. */
export const ProposedCart = Schema.Struct({
  items: Schema.NonEmptyArray(Schema.Struct({ productId: SilpoProductId, quantity: Schema.Finite })),
  /** Absent on a proposal that is applied as one that sets (`asProposed` in the agent). */
  mode: Schema.optionalKey(Schema.Literals(["fill", "set"]))
})
export type ProposedCart = typeof ProposedCart.Type

/**
 * What the change does to one product's quantity. `to` is what the cart holds afterwards. Without a
 * reading of the cart it is only known what is asked for: `Set` to it, or `AtLeast` it.
 */
export type CartEffect =
  | { readonly _tag: "Removed"; readonly from: Option.Option<number>; readonly to: 0 }
  | { readonly _tag: "Added"; readonly to: number }
  | { readonly _tag: "Changed"; readonly from: number; readonly to: number }
  | { readonly _tag: "Unchanged"; readonly to: number }
  | { readonly _tag: "Set"; readonly to: number }
  | { readonly _tag: "AtLeast"; readonly to: number }

export interface ProposedLine {
  readonly productId: SilpoProductId
  readonly title: string
  readonly offer: Option.Option<ProductOffer>
  readonly effect: CartEffect
}

const effectOf = (mode: "fill" | "set", asked: number, inCart: number | undefined): CartEffect => {
  if (inCart === undefined) {
    if (mode === "fill") return { _tag: "AtLeast", to: asked }
    return asked === 0 ? { _tag: "Removed", from: Option.none(), to: 0 } : { _tag: "Set", to: asked }
  }
  // Filling keeps what the cart holds more of.
  const to = mode === "fill" ? Math.max(asked, inCart) : asked
  if (to === inCart) return { _tag: "Unchanged", to }
  if (to === 0) return { _tag: "Removed", from: Option.some(inCart), to: 0 }
  return inCart === 0 ? { _tag: "Added", to } : { _tag: "Changed", from: inCart, to }
}

/**
 * Every product of a proposed cart change, once, or none: a change is never offered with a product
 * the Member was not told of. Filling removes nothing, so a fill to zero cannot be told truthfully.
 * A product named twice comes out as the tool applies it: filling adds the amounts up, setting keeps
 * the last one.
 */
export const proposedLines = (
  { items, mode = "set" }: ProposedCart,
  products: ReadonlyMap<SilpoProductId, ProposedProduct>
): Option.Option<readonly ProposedLine[]> => {
  const asked = new Map<SilpoProductId, number>()
  for (const { productId, quantity } of items) {
    asked.set(productId, mode === "fill" ? (asked.get(productId) ?? 0) + quantity : quantity)
  }
  const lines = [...asked].flatMap(([productId, quantity]): readonly ProposedLine[] => {
    const product = products.get(productId)
    if (product === undefined || (mode === "fill" && quantity === 0)) return []
    return [
      {
        productId,
        title: product.title,
        offer: Option.fromUndefinedOr(product.offer),
        effect: effectOf(mode, quantity, product.inCart)
      }
    ]
  })
  return lines.length === asked.size ? Option.some(lines) : Option.none()
}

export interface LineCost {
  /** In kopiykas, so that sums are exact. */
  readonly kopiykas: number
  /** The bundle price the figure rests on. */
  readonly bundle: Option.Option<SpecialPrice>
}

const kopiykas = (hryvnias: number): number => Math.round(hryvnias * 100)

/** A quantity in thousandths: a weighed one is kilograms to the gram. */
const thousandths = (quantity: number): number => Math.round(quantity * 1000)

const at = (unitPrice: number, quantity: number): number =>
  Math.round((kopiykas(unitPrice) * thousandths(quantity)) / 1000)

const bundled = (offer: ProductOffer, special: SpecialPrice, quantity: number): Option.Option<number> => {
  if (thousandths(quantity) < thousandths(special.count)) return Option.none()
  switch (special.type) {
    case "from":
      return Option.some(at(special.price, quantity))
    case "every": {
      // Silpo says "one unit per count", which a weight does not have.
      if (offer.weighted) return Option.none()
      const cheaper = Math.floor(quantity / special.count)
      return Option.some(at(offer.price, quantity) - cheaper * (kopiykas(offer.price) - kopiykas(special.price)))
    }
    default:
      return Option.none()
  }
}

/** What `quantity` of a product costs, with a bundle price when that is lower. None without a price. */
export const lineCost = (offer: ProductOffer, quantity: number): Option.Option<LineCost> => {
  if (offer.price <= 0) return Option.none()
  const plain: LineCost = { kopiykas: at(offer.price, quantity), bundle: Option.none() }
  return Option.some(
    (offer.specialPrices ?? []).reduce((best, special) => {
      const cost = bundled(offer, special, quantity)
      return Option.isSome(cost) && cost.value < best.kopiykas
        ? { kopiykas: cost.value, bundle: Option.some(special) }
        : best
    }, plain)
  )
}

export const costOfLine = ({ effect, offer }: ProposedLine): Option.Option<LineCost> =>
  effect.to === 0 ? Option.none() : Option.flatMap(offer, (found) => lineCost(found, effect.to))

/** What the products the change leaves in the cart would cost. An estimate, whatever it says. */
export interface CartEstimate {
  readonly kopiykas: number
  readonly priced: number
  /** Products that stay in the cart with no known price, so the sum is short of them. */
  readonly unpriced: number
}

export const cartEstimate = (lines: readonly ProposedLine[]): CartEstimate =>
  lines
    .filter(({ effect }) => effect.to > 0)
    .reduce<CartEstimate>(
      (sum, line) =>
        Option.match(costOfLine(line), {
          onNone: () => ({ ...sum, unpriced: sum.unpriced + 1 }),
          onSome: (cost) => ({ ...sum, kopiykas: sum.kopiykas + cost.kopiykas, priced: sum.priced + 1 })
        }),
      { kopiykas: 0, priced: 0, unpriced: 0 }
    )
