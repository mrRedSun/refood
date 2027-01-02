import {
  pantryChangeKind,
  pantryDisplayAmount,
  PantryPlace,
  type PantryLine,
  type PantryLineChange,
  type PantryStock,
  type ToolCard
} from "@refood/domain"
import { Option } from "effect"
import type { ReactNode } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatNumber } from "../../../i18n/plural.ts"
import { LevelMark } from "../../pantry/level.tsx"
import { CardSection, Nothing, useCapped } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "Pantry" }>

/** A stock and an amount in the Member's words, such as "1.5 kg" or a staple's level. */
const useStockText = () => {
  const { t, locale } = useI18n()
  const amount = (kept: Extract<PantryStock, { readonly _tag: "Measured" }>["amount"]) => {
    const { quantity, unit } = pantryDisplayAmount(kept)
    return `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`
  }
  const stock = (held: PantryStock) => (held._tag === "Staple" ? t.pantry.levels[held.level] : amount(held.amount))
  /** As `stock`, with what runs low marked as it is on the Pantry's screen. */
  const figure = (held: PantryStock) =>
    held._tag === "Staple" && held.level === "low" ? <LevelMark level="low" /> : stock(held)
  return { amount, stock, figure }
}

const ChangeRow = ({ change, corrected }: { readonly change: PantryLineChange; readonly corrected: boolean }) => {
  const { t } = useI18n()
  const words = t.chatCards.pantry
  const { amount, stock, figure: shownStock } = useStockText()
  const line = (): { readonly name: string; readonly figure: ReactNode; readonly notes: readonly string[] } => {
    switch (change._tag) {
      case "Added":
        return { name: change.after.name, figure: shownStock(change.after.stock), notes: [] }
      case "Removed":
        return {
          name: change.before.name,
          figure: shownStock(change.before.stock),
          notes: Option.toArray(Option.map(change.shortBy, (short) => words.short(amount(short))))
        }
      case "Changed": {
        const { before, after } = change
        const [was, is] = [stock(before.stock), stock(after.stock)]
        return {
          name: before.name === after.name ? after.name : `${before.name} → ${after.name}`,
          figure:
            was === is ? (
              shownStock(after.stock)
            ) : (
              <>
                {was} → {shownStock(after.stock)}
              </>
            ),
          notes:
            before.place === after.place ? [] : [`${t.pantry.places[before.place]} → ${t.pantry.places[after.place]}`]
        }
      }
    }
  }
  const { name, figure, notes } = line()
  const told = pantryChangeKind(change)
  // A corrected amount says nothing of food used or bought.
  const kind = corrected && change._tag === "Changed" ? "set" : told
  return (
    <li className="flex min-h-11 flex-wrap items-baseline gap-x-3 border-t border-border py-2">
      <span className="min-w-0 flex-1 basis-40">
        <span className="block text-callout break-words text-text">{name}</span>
        <span className="block text-footnote text-text-muted">{[words.kinds[kind], ...notes].join(" · ")}</span>
      </span>
      <span
        className={
          kind === "removed"
            ? "text-callout text-text-muted tabular-nums line-through"
            : "text-callout font-semibold text-text tabular-nums"
        }
      >
        {figure}
      </span>
    </li>
  )
}

export const PantryChanges = ({
  changes,
  summary,
  action,
  corrected = false,
  children
}: {
  readonly changes: readonly PantryLineChange[]
  /** The amounts were set to what was seen, so a changed line reads as changed. */
  readonly corrected?: boolean
  /** In place of how many there are. */
  readonly summary?: string
  readonly action?: ReactNode
  readonly children?: ReactNode
}) => {
  const { t } = useI18n()
  const words = t.chatCards.pantry
  const { shown, toggle } = useCapped(changes, 10)
  return (
    <CardSection
      title={words.changed}
      summary={summary ?? words.count(changes.length)}
      action={action}
      className="max-w-[68ch]"
    >
      <ul>
        {shown.map((change, index) => (
          // A card never changes, so a line's place in it identifies it.
          <ChangeRow key={index} change={change} corrected={corrected} />
        ))}
      </ul>
      {toggle}
      {children}
    </CardSection>
  )
}

const Contents = ({ items }: { readonly items: readonly PantryLine[] }) => {
  const { t } = useI18n()
  const words = t.chatCards.pantry
  const { figure } = useStockText()
  const ordered = PantryPlace.literals.flatMap((place) => items.filter((item) => item.place === place))
  const { shown, toggle } = useCapped(ordered, 12)
  return (
    <CardSection title={words.contents} summary={items.length === 0 ? undefined : words.count(items.length)}>
      {items.length === 0 ? <Nothing text={words.empty} /> : null}
      <div className="@2xl:columns-2 @2xl:gap-x-10 @5xl:columns-3">
        {PantryPlace.literals.map((place) => {
          const held = shown.filter((item) => item.place === place)
          return held.length === 0 ? null : (
            <div key={place} className="break-inside-avoid pb-2">
              <h4 className="py-1 text-footnote font-semibold text-text-muted">{t.pantry.places[place]}</h4>
              <ul>
                {held.map((item, index) => (
                  <li key={index} className="flex items-baseline gap-3 border-t border-border py-2">
                    <span className="min-w-0 flex-1 text-callout break-words text-text">{item.name}</span>
                    <span className="text-callout text-text-muted tabular-nums">{figure(item.stock)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      {toggle}
    </CardSection>
  )
}

/** What the chef changed in the Pantry, or what it read there, as it was at that moment. */
export const PantryCard = ({ card }: { readonly card: Card }) =>
  card.shows._tag === "Changes" ? <PantryChanges changes={card.shows.changes} /> : <Contents items={card.shows.items} />
