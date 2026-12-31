import type { ToolCard } from "@refood/domain"
import { Icon, Minus, PenLine, Plus, ShoppingBasket } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { CardFrame } from "./CardFrame.tsx"

type CartChangeCard = Extract<ToolCard, { readonly _tag: "CartChange" }>

/** What changed in the Silpo cart, product by product. */
export const CartCard = ({ card }: { readonly card: CartChangeCard }) => {
  const { t } = useI18n()
  return (
    <CardFrame icon={ShoppingBasket} title={t.kitchen.cards.cartTitle}>
      <ul className="flex flex-col divide-y divide-border">
        {card.diff.map((change) => (
          <li key={change.productId} className="flex items-start gap-2 py-2">
            <span className={change.from === 0 ? "text-success" : change.to === 0 ? "text-danger" : "text-text-muted"}>
              <Icon icon={change.from === 0 ? Plus : change.to === 0 ? Minus : PenLine} size={16} />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-callout break-words text-text">{change.title ?? t.shopping.unnamedProduct}</span>
              <span className="text-footnote tabular-nums text-text-muted">
                {t.shopping.quantityChange(change.from, change.to)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </CardFrame>
  )
}
