import type { ToolCard } from "@refood/domain"
import { cx, ShoppingBasket } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { CardFrame } from "./CardFrame.tsx"

/** Products Silpo offers, with what each costs and whether it is there. Their text is Silpo's. */
export const ProductsCard = ({
  products
}: {
  readonly products: Extract<ToolCard, { readonly _tag: "Products" }>["products"]
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  return (
    <CardFrame icon={ShoppingBasket} title={words.productsTitle}>
      {products.length === 0 ? (
        <p className="text-callout text-text-muted">{t.shopping.notFound}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {products.map((product) => (
            <li key={product.productId} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
              <span className="min-w-0 flex-1 basis-40 text-callout break-words text-text">
                {product.title}
                {typeof product.displayRatio === "string" ? (
                  <span className="text-footnote text-text-muted"> · {product.displayRatio}</span>
                ) : null}
              </span>
              <span className="shrink-0 text-callout tabular-nums text-text">
                {t.shopping.price(product.price, product.unit)}
              </span>
              <span className={cx("w-full text-footnote", product.inStock ? "text-success" : "text-danger")}>
                {product.inStock ? words.inStock : t.shopping.outOfStock}
              </span>
            </li>
          ))}
        </ul>
      )}
    </CardFrame>
  )
}
