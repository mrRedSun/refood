import type { ToolCard } from "@refood/domain"
import { cx } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { CardSection, Nothing, useCapped } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "CartChange" }>

const figure = "w-20 py-2 pl-2 text-right align-baseline tabular-nums"

/** What changed in the Silpo cart, by product name, with the number before and after. */
export const CartChangeCard = ({ card }: { readonly card: Card }) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.cart
  const { shown, toggle } = useCapped(card.diff, 8)
  // A no-break space, so a narrow column never parts a number from its unit.
  const amount = (quantity: number, unit: "kg" | "pcs" | undefined) =>
    unit === undefined ? formatNumber(locale, quantity) : `${formatNumber(locale, quantity)}\u00a0${words.units[unit]}`
  return (
    <CardSection title={words.title} className="max-w-2xl">
      {card.diff.length === 0 ? (
        <Nothing text={words.empty} />
      ) : (
        <table className="w-full table-fixed text-body dense:text-callout">
          <thead className="text-footnote text-text-muted">
            <tr>
              <th scope="col" className="py-1 text-left font-medium">
                {words.product}
              </th>
              <th scope="col" className={cx(figure, "!py-1 font-medium")}>
                {words.was}
              </th>
              <th scope="col" className={cx(figure, "!py-1 font-medium")}>
                {words.now}
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ productId, title, from, to, unit }) => (
              <tr key={productId} className="border-t border-border">
                <th
                  scope="row"
                  className={cx(
                    "py-2 text-left font-normal break-words",
                    title === undefined || to === 0 ? "text-text-muted" : "text-text"
                  )}
                >
                  {title ?? words.unnamed}
                </th>
                <td className={cx(figure, "text-text-muted")}>{amount(from, unit)}</td>
                <td className={cx(figure, "font-semibold text-text")}>{amount(to, unit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {toggle}
    </CardSection>
  )
}
