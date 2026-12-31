import type { ShoppingList, ShoppingListItem, ShoppingListItemId, ToolCard } from "@refood/domain"
import { CheckRow, ShoppingBasket } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useCallback } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { calls } from "../../../api/WebApi.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { withPendingTicks } from "../../plan/shopping.ts"
import { useShoppingList } from "../../plan/useShoppingList.ts"
import { CardFrame } from "./CardFrame.tsx"

type ShoppingListCard = Extract<ToolCard, { readonly _tag: "ShoppingList" }>

/** What can be done with the lines: tick them, or only read them when the list cannot be written. */
type Ticking =
  | { readonly _tag: "Ticking"; readonly tick: (id: ShoppingListItemId, checked: boolean) => void }
  | { readonly _tag: "Reading" }

const Lines = ({ items, ticking }: { readonly items: readonly ShoppingListItem[]; readonly ticking: Ticking }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const amountOf = (item: ShoppingListItem) =>
    Option.getOrUndefined(
      Option.map(item.amount, ({ quantity, unit }) => `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`)
    )
  const groups = [
    { heading: t.shopping.list, lines: items.filter((item) => !item.checked) },
    { heading: words.ticked, lines: items.filter((item) => item.checked) }
  ].filter((group) => group.lines.length > 0)
  return (
    <>
      {groups.map(({ heading, lines }) => (
        <div key={heading} className="flex flex-col gap-1">
          <h4 className="text-footnote font-semibold text-text-muted">{heading}</h4>
          <ul className="grid grid-cols-1 gap-x-4 @2xl:grid-cols-2">
            {lines.map((item) => {
              const amount = amountOf(item)
              return (
                <li key={item.id} className="relative min-w-0">
                  {ticking._tag === "Ticking" ? (
                    <CheckRow
                      title={item.name}
                      {...(amount === undefined ? {} : { description: amount })}
                      checked={item.checked}
                      onChange={(checked) => {
                        ticking.tick(item.id, checked)
                      }}
                    />
                  ) : (
                    <p className="flex justify-between gap-3 py-1 text-callout text-text">
                      <span className="min-w-0 break-words">{item.name}</span>
                      <span className="shrink-0 tabular-nums text-text-muted">{amount}</span>
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </>
  )
}

const Live = ({
  list,
  replace,
  reload
}: {
  readonly list: ShoppingList
  readonly replace: (list: ShoppingList) => void
  readonly reload: () => void
}) => {
  const { tick, pending } = useShoppingList(list, replace, reload)
  return <Lines items={withPendingTicks(list.items, pending)} ticking={{ _tag: "Ticking", tick }} />
}

/**
 * A ShoppingList, ticked in place. The card holds the lines as the agent saw them; ticking needs the
 * list's version, so the card reads the current list and shows it while it is still the same one.
 */
export const ShoppingCard = ({ card }: { readonly card: ShoppingListCard }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const current = useRemote(calls.currentList)
  const { replace: replaceRemote, reload } = current
  const replace = useCallback(
    (list: ShoppingList) => {
      replaceRemote(Option.some(list))
    },
    [replaceRemote]
  )
  const live =
    current.state._tag === "Ready"
      ? Option.filter(current.state.value, (list) => list.id === card.listId)
      : Option.none<ShoppingList>()
  // Only a list read and found to be another one is called old: a failed read says nothing about it.
  const replaced = current.state._tag === "Ready" && Option.isNone(live)
  return (
    <CardFrame
      icon={ShoppingBasket}
      title={words.shoppingTitle}
      action={
        <Link
          to="/plan"
          search={{ view: "shopping" }}
          className="inline-flex min-h-11 items-center px-2 text-callout text-accent underline dense:min-h-9"
        >
          {words.openList}
        </Link>
      }
    >
      {replaced ? <p className="text-footnote text-text-muted">{words.olderList}</p> : null}
      {Option.match(live, {
        onNone: () =>
          card.items.length === 0 ? (
            <p className="text-callout text-text-muted">{words.emptyList}</p>
          ) : (
            <Lines items={card.items} ticking={{ _tag: "Reading" }} />
          ),
        onSome: (list) => <Live list={list} replace={replace} reload={reload} />
      })}
    </CardFrame>
  )
}
