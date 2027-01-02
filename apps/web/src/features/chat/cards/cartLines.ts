import { cartEstimate, type Locale, type ProductOffer, type ProposedLine, type SpecialPrice } from "@refood/domain"
import { Option } from "effect"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { formatMoney } from "../../../i18n/plural.ts"

// The words of a proposed cart change: its groups, amounts, prices and warnings.

interface Words {
  readonly t: Dictionary
  readonly locale: Locale
}

export type EffectTag = ProposedLine["effect"]["_tag"]

/** What goes is read first. */
const groupOrder: readonly EffectTag[] = ["Removed", "Added", "Changed", "Set", "AtLeast", "Unchanged"]

export interface LineGroup {
  readonly kind: EffectTag
  readonly lines: readonly ProposedLine[]
}

export const groupedLines = (lines: readonly ProposedLine[]): readonly LineGroup[] =>
  groupOrder.flatMap((kind) => {
    const found = lines.filter((line) => line.effect._tag === kind)
    return found.length === 0 ? [] : [{ kind, lines: found }]
  })

const numberText = (quantity: number, locale: Locale): string =>
  new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(quantity)

/** How much of a product a cart holds: kilograms to the gram of a weighed one, else the bare count. */
export const cartQuantityText = (quantity: number, weighed: boolean, { t, locale }: Words): string =>
  weighed ? t.chat.cart.kilos(numberText(quantity, locale)) : numberText(quantity, locale)

/** A quantity with its unit: kilograms to the gram, pieces, or the bare number when Silpo said neither. */
export const quantityText = (quantity: number, offer: Option.Option<ProductOffer>, words: Words): string =>
  Option.match(offer, {
    onNone: () => cartQuantityText(quantity, false, words),
    onSome: ({ weighted }) =>
      weighted ? cartQuantityText(quantity, true, words) : words.t.chat.cart.pieces(numberText(quantity, words.locale))
  })

/** What the cart will hold of the product, or held of one that goes. Empty when neither is known. */
export const amountText = ({ effect, offer }: ProposedLine, words: Words): string => {
  const of = (quantity: number) => quantityText(quantity, offer, words)
  switch (effect._tag) {
    case "Removed":
      return Option.match(effect.from, { onNone: () => "", onSome: (from) => words.t.chat.cart.was(of(from)) })
    case "Changed":
      return `${of(effect.from)} → ${of(effect.to)}`
    case "AtLeast":
      return words.t.chat.cart.atLeast(of(effect.to))
    case "Added":
    case "Set":
    case "Unchanged":
      return of(effect.to)
  }
}

export const moneyText = (kopiykas: number, locale: Locale): string => formatMoney(locale, kopiykas / 100)

/** A price for one unit: a pack or piece, or a kilogram of a weighed product. */
export const unitPriceText = (price: number, weighted: boolean, { t, locale }: Words): string =>
  (weighted ? t.chat.cart.perKg : t.chat.cart.perPiece)(formatMoney(locale, price))

const bundleText = (special: SpecialPrice, offer: ProductOffer, words: Words): Option.Option<string> => {
  const price = unitPriceText(special.price, offer.weighted, words)
  const count = quantityText(special.count, Option.some(offer), words)
  switch (special.type) {
    case "from":
      return Option.some(words.t.chat.cart.bundleFrom(count, price))
    case "every":
      return offer.weighted
        ? Option.none()
        : Option.some(words.t.chat.cart.bundleEvery(quantityText(special.count, Option.none(), words), price))
    default:
      return Option.none()
  }
}

/** Silpo's bundle prices, as offers the Member can read. */
export const bundleTexts = (offer: ProductOffer, words: Words): readonly string[] =>
  (offer.specialPrices ?? []).flatMap((special) => Option.toArray(bundleText(special, offer, words)))

/** Why the cart may not get what the line says: Silpo has none, or fewer. */
export const stockWarning = ({ effect, offer }: ProposedLine, words: Words): Option.Option<string> =>
  Option.flatMap(offer, (found) => {
    if (effect.to === 0) return Option.none()
    if (!found.inStock) return Option.some(words.t.shopping.outOfStock)
    const left = found.stock
    return left !== undefined && effect.to > left
      ? Option.some(words.t.chat.cart.onlyLeft(quantityText(left, offer, words)))
      : Option.none()
  })

export interface TotalText {
  /** None when no product that stays has a price. */
  readonly sum: Option.Option<string>
  /** Said when the sum is short of products that have no price. */
  readonly short: Option.Option<string>
}

/** The estimate, or none for a change that leaves nothing of its products in the cart. */
export const totalText = (lines: readonly ProposedLine[], { t, locale }: Words): Option.Option<TotalText> => {
  const { kopiykas, priced, unpriced } = cartEstimate(lines)
  if (priced + unpriced === 0) return Option.none()
  return Option.some({
    sum: priced === 0 ? Option.none() : Option.some(`≈ ${moneyText(kopiykas, locale)}`),
    short: unpriced === 0 ? Option.none() : Option.some(t.chat.cart.unpriced(unpriced))
  })
}
