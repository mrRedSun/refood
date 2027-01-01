import type { ProductCandidate, ProductSearch } from "@refood/domain"
import { cx } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatMoney } from "../../../i18n/plural.ts"
import { actionStyle, CardSection, Nothing } from "./Section.tsx"

/**
 * How much of one search shows until asked for the rest, of each when there are several, and of each
 * when there are so many that the list is a week's shopping.
 */
const alone = 8
const each = 3
const many = { searches: 6, each: 1 }

const Row = ({ product }: { readonly product: ProductCandidate }) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.products
  const { weighted, unit } = product
  return (
    <li className="flex min-h-14 break-inside-avoid items-baseline gap-4 border-t border-border py-2">
      <span className="min-w-0 flex-1">
        <span
          className={cx(
            "block text-body break-words dense:text-callout",
            product.inStock ? "text-text" : "text-text-muted"
          )}
        >
          {product.title === "" ? words.unnamed : product.title}
        </span>
        <span className="block text-footnote text-text-muted">
          {weighted === true ? words.perKg : unit === "pcs" ? words.perPiece : unit}
          {product.inStock ? null : <span className="font-semibold text-danger"> · {t.shopping.outOfStock}</span>}
        </span>
      </span>
      <span
        className={cx(
          "shrink-0 text-right text-body font-semibold tabular-nums dense:text-callout",
          product.inStock ? "text-text" : "text-text-muted"
        )}
      >
        {formatMoney(locale, product.price)}
      </span>
    </li>
  )
}

/**
 * What Silpo offered, with a part for each search. The card carries no pictures, and the app loads
 * none from outside, so a list is one of names and figures: package under the name, price in its own
 * column.
 */
export const ProductsCard = ({ searches }: { readonly searches: readonly ProductSearch[] }) => {
  const { t } = useI18n()
  const words = t.chatCards.products
  const [open, setOpen] = useState(false)
  const several = searches.length > 1
  const total = searches.reduce((sum, { products }) => sum + products.length, 0)
  // Hiding one row behind a button would save nothing.
  const cap = searches.length > many.searches ? many.each : several ? each : alone
  const long = searches.some(({ products }) => products.length > cap + 1)
  const shown = (products: readonly ProductCandidate[]) =>
    open || products.length <= cap + 1 ? products : products.slice(0, cap)
  return (
    <CardSection title={words.title}>
      {total === 0 ? <Nothing text={words.empty} /> : null}
      {searches.map(({ products, query }, index) => (
        <div key={index} className="min-w-0">
          {several && Option.isSome(query) ? (
            <h4 className="pt-3 pb-1 text-footnote font-semibold break-words text-text-muted">{query.value}</h4>
          ) : null}
          <ul className="@2xl:columns-2 @2xl:gap-x-10 @6xl:columns-3">
            {shown(products).map((product) => (
              <Row key={product.productId} product={product} />
            ))}
          </ul>
        </div>
      ))}
      {long ? (
        <button
          type="button"
          aria-expanded={open}
          className={cx(actionStyle, "self-start")}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {open ? t.chatCards.showFewer : t.chatCards.showAll(total)}
        </button>
      ) : null}
    </CardSection>
  )
}
