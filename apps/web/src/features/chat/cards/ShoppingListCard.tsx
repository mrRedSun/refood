import type { ToolCard } from "@refood/domain"
import { CheckRow, cx } from "@refood/ui"
import { Option } from "effect"
import { useEffect } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { useShoppingStore } from "../../plan/ShoppingListStore.tsx"
import { useShoppingList } from "../../plan/useShoppingList.ts"
import { listLines, standingOf, type Standing } from "./listLines.ts"
import { actionStyle, CardLink, CardSection, Nothing, useCapped } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "ShoppingList" }>

const Note = ({ standing, retry }: { readonly standing: Standing; readonly retry: () => void }) => {
  const { t } = useI18n()
  const words = t.chatCards.list
  switch (standing._tag) {
    case "Reading":
    case "Current":
      return null
    case "Replaced":
      return <p className="text-footnote text-text-muted">{words.replaced}</p>
    case "Failed":
      return (
        <p role="alert" className="flex flex-wrap items-center gap-x-3 text-footnote text-danger">
          {words.unread}
          <button type="button" className={actionStyle} onClick={retry}>
            {t.tryAgain}
          </button>
        </p>
      )
  }
}

/** The ShoppingList, ticked in place: the same list and the same ticks as in the plan tab. */
export const ShoppingListCard = ({ card }: { readonly card: Card }) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.list
  const { state, refresh } = useShoppingStore()
  const { tick, pending } = useShoppingList()
  useEffect(refresh, [refresh])
  const standing = standingOf(card.listId, state)
  const lines = listLines(card, standing, pending)
  const { shown, toggle } = useCapped(lines, 10)
  const left = lines.filter((line) => !line.checked && line.state !== "removed").length
  const summary = card.items.length === 0 ? undefined : left === 0 ? words.allTicked : words.toBuy(left)
  return (
    <CardSection
      title={words.title}
      summary={summary}
      action={<CardLink to="/plan" search={{ view: "shopping" }} label={words.open} />}
    >
      {card.items.length === 0 ? <Nothing text={words.empty} /> : null}
      <ul className="@2xl:columns-2 @2xl:gap-x-10 @5xl:columns-3">
        {shown.map(({ item, checked, state: line }) => (
          <li key={item.id} className="break-inside-avoid border-t border-border">
            {/* The row's hover reaches past the edge, so that its tick stands on it. */}
            <div className={cx("-mx-3", line === "removed" && "opacity-60")}>
              <CheckRow
                className="rounded-md !px-3"
                title={item.name}
                {...(line === "removed" ? { description: words.removed } : {})}
                {...Option.match(item.amount, {
                  onNone: () => ({}),
                  onSome: ({ quantity, unit }) => ({
                    figure: `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`
                  })
                })}
                checked={checked}
                disabled={line !== "ticking"}
                onChange={(next) => {
                  tick(item.id, next)
                }}
              />
            </div>
          </li>
        ))}
      </ul>
      {toggle}
      {/* Below the rows, so that reading the list moves none of them. */}
      <Note standing={standing} retry={refresh} />
    </CardSection>
  )
}
