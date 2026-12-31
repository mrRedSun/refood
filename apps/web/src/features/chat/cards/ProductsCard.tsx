import type { ToolCard } from "@refood/domain"
import { cx } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatMoney } from "../../../i18n/plural.ts"
import { CardSection, Nothing, useCapped } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "Products" }>
type Product = Card["products"][number]

/**
 * What Silpo offered. The card carries no pictures, and the app loads none from outside, so the list
 * is one of names and figures: package under the name, price in its own column.
 */
export const ProductsCard = ({ card }: { readonly card: Card }) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.products
  const { shown, toggle } = useCapped(card.products, 8)
  const packageOf = ({ weighted, unit }: Product): string =>
    weighted === true ? words.perKg : unit === "pcs" ? words.perPiece : unit
  return (
    <CardSection title={words.title}>
      {card.products.length === 0 ? <Nothing text={words.empty} /> : null}
      <ul className="@2xl:columns-2 @2xl:gap-x-10 @6xl:columns-3">
        {shown.map((product) => (
          <li
            key={product.productId}
            className="flex min-h-14 break-inside-avoid items-baseline gap-4 border-t border-border py-2"
          >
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
                {packageOf(product)}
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
        ))}
      </ul>
      {toggle}
    </CardSection>
  )
}
