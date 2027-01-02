import { pantryScaled, type PantryItem, type StapleLevel } from "@refood/domain"
import { Button, cx, Icon, IconButton, Minus, Plus, TriangleAlert, useSpring } from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion } from "motion/react"
import { useEffect, useRef } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { keepsText, mealName } from "./HomeMadeDetail.tsx"
import { LevelMark } from "./level.tsx"
import { mealsFor } from "./model/homeMade.ts"
import { nextLevel } from "./model/stock.ts"
import { formatQuantity, itemText } from "./model/words.ts"
import type { PantryView } from "./usePantryView.ts"

/** A staple's level, which one tap turns to the next. */
const StapleButton = ({
  item,
  level,
  view
}: {
  readonly item: PantryItem
  readonly level: StapleLevel
  readonly view: PantryView
}) => {
  const { t } = useI18n()
  const { levels, changeLevel } = t.pantry
  return (
    <button
      type="button"
      disabled={!view.online}
      aria-label={changeLevel(item.name, levels[level], levels[nextLevel[level]])}
      onClick={() => {
        view.setStepping(undefined)
        view.store.tap(item.id, { _tag: "Cycle" })
      }}
      className="group/level ml-auto flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-end disabled:cursor-default dense:min-h-9"
    >
      <LevelMark
        level={level}
        // On hand is the usual case and stays quiet, level with the amounts around it.
        className={cx(
          "transition-colors",
          level === "onHand" && "-mr-2.5 group-hover/level:bg-surface-muted group-active/level:bg-surface-pressed"
        )}
      />
    </button>
  )
}

/** An amount, which a tap opens into minus and plus. */
const AmountControl = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const taps = view.store.state.waiting.get(item.id) ?? view.store.state.sending.get(item.id)
  // A conflict asks for an answer first.
  const open = view.stepping === item.id && !view.store.state.conflicts.has(item.id)
  const opener = useRef<HTMLButtonElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const group = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(false)
  const { setStepping } = view

  // The focus follows the control, so that the keyboard goes where the pointer went.
  useEffect(() => {
    if (open) more.current?.focus({ preventScroll: true })
    else if (wasOpen.current && document.activeElement === document.body) opener.current?.focus({ preventScroll: true })
    wasOpen.current = open
  }, [open])

  // A press anywhere else puts the buttons away; not every browser moves the focus on a tap.
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && group.current?.contains(event.target) === false) setStepping(undefined)
    }
    document.addEventListener("pointerdown", outside)
    return () => {
      document.removeEventListener("pointerdown", outside)
    }
  }, [open, setStepping])

  if (item.stock._tag !== "Measured") return null
  const amount = taps?.target._tag === "Amount" ? taps.target : item.stock.amount
  const usedUp = amount.quantity === 0
  const shown = pantryScaled(amount)
  const text = `${formatQuantity(locale, shown.quantity)} ${t.shopping.units[shown.unit]}`

  return (
    <>
      {/* Stays in the row while the buttons lie over it, so that nothing moves. */}
      <button
        ref={opener}
        type="button"
        disabled={!view.online}
        aria-expanded={open}
        aria-label={t.pantry.changeAmount(item.name, text)}
        onClick={() => {
          setStepping(item.id)
        }}
        className={cx(
          "group/amount ml-auto flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-end disabled:cursor-default dense:min-h-9",
          open && "invisible"
        )}
      >
        <span className="-mr-2.5 rounded-tag px-2.5 py-0.5 text-body tabular-nums text-text transition-colors group-hover/amount:bg-surface-muted group-active/amount:bg-surface-pressed dense:text-callout">
          {usedUp ? t.pantry.willRemove : text}
        </span>
      </button>
      {open ? (
        <div className="absolute inset-y-0 right-0 z-10 flex items-center bg-(--row) pr-2 dense:pr-1">
          {/* The end of a long name fades out under the buttons. */}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-full w-8 bg-linear-to-l from-(--row) to-transparent"
          />
          <div
            ref={group}
            role="group"
            aria-label={item.name}
            title={item.name}
            className="flex items-center rounded-control bg-surface-muted"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return
              event.stopPropagation()
              setStepping(undefined)
            }}
            onBlur={(event) => {
              if (event.relatedTarget !== null && !event.currentTarget.contains(event.relatedTarget)) {
                setStepping(undefined)
              }
            }}
          >
            <IconButton
              icon={Minus}
              label={t.pantry.less(item.name)}
              disabled={usedUp || !view.online}
              className="hover:bg-surface-pressed"
              onClick={() => {
                view.store.tap(item.id, { _tag: "Step", direction: -1 })
              }}
            />
            <button
              type="button"
              aria-expanded="true"
              aria-label={t.pantry.closeSteps(item.name, text)}
              onClick={() => {
                setStepping(undefined)
              }}
              className="min-h-11 min-w-18 cursor-pointer text-center text-callout font-semibold tabular-nums text-text dense:min-h-9 dense:min-w-14"
            >
              <output aria-live="polite">{usedUp ? t.pantry.willRemove : text}</output>
            </button>
            <IconButton
              ref={more}
              icon={Plus}
              label={t.pantry.more(item.name)}
              disabled={!view.online}
              className="hover:bg-surface-pressed"
              onClick={() => {
                view.store.tap(item.id, { _tag: "Step", direction: 1 })
              }}
            />
          </div>
        </div>
      ) : null}
    </>
  )
}

/** Why taps were refused: what the item is now, and a way to make them again. */
const Conflict = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  return (
    <div role="alert" className="flex w-full flex-col gap-1 pb-2">
      <p className="flex items-start gap-2 text-footnote text-text">
        <Icon icon={TriangleAlert} size={14} className="mt-0.5 shrink-0" />
        <span>{t.pantry.conflict(item.name, itemText({ locale, t }, item))}</span>
      </p>
      {/* Pulled left by a ghost button's padding, so that the words keep the left edge. */}
      <div className="-ml-5 flex flex-wrap dense:-ml-3.5">
        <Button
          variant="ghost"
          className="text-accent"
          onClick={() => {
            view.store.repeat(item.id)
          }}
        >
          {t.pantry.repeat}
        </Button>
        <Button
          variant="ghost"
          onClick={() => {
            view.store.dismiss(item.id)
          }}
        >
          {t.pantry.keep}
        </Button>
      </div>
    </div>
  )
}

/** Under the name of food made at home: how long it keeps and the meals it is set aside for. */
const About = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const words = { t, locale }
  const planned = Option.map(view.meals.meals, (all) => mealsFor(item.id, all))
  return (
    <span id={`about-${item.id}`} className="block text-footnote text-text-muted">
      {Option.match(keepsText(words, item), {
        onNone: () => null,
        onSome: (text) => <span className="block first-letter:uppercase">{text}</span>
      })}
      {Option.match(planned, {
        onNone: () => null,
        onSome: (meals) => (
          <span className="block">
            {meals.length === 0
              ? t.pantry.home.free
              : t.pantry.home.forMeals(meals.map((meal) => mealName(words, meal)).join("; "))}
          </span>
        )
      })}
    </span>
  )
}

/** One item: its name, which opens it, and how much there is. */
export const ItemRow = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t } = useI18n()
  const { transition } = useSpring("layout")
  const fresh = view.store.state.fresh.has(item.id)
  const out = item.stock._tag === "Staple" && item.stock.level === "out"
  const editing = view.editor._tag !== "Closed" && view.editor._tag !== "New" && view.editor.item.id === item.id
  /** Food made at home opens in full first, and says how long it keeps and what it is for. */
  const homeMade = Option.isSome(item.homeMade)
  return (
    <motion.li
      layout="position"
      transition={transition}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      data-fresh={fresh ? "" : undefined}
      className={cx(
        "relative flex min-h-12 break-inside-avoid flex-wrap items-center gap-x-3 px-4 transition-colors duration-500 dense:min-h-10 dense:px-3",
        // The row's colour, which the stepper over it takes too.
        fresh || editing ? "bg-accent-soft [--row:var(--rf-color-accent-soft)]" : "[--row:var(--rf-color-surface)]"
      )}
    >
      <button
        type="button"
        aria-label={homeMade ? t.pantry.home.open(item.name) : t.pantry.edit(item.name)}
        aria-describedby={homeMade ? `about-${item.id}` : undefined}
        title={item.name}
        aria-current={editing ? "true" : undefined}
        onClick={() => {
          if (homeMade) view.detail(item)
          else view.edit(item)
        }}
        className={cx(
          // As wide as its longest word at least, so that the amount moves down before a word is broken.
          "min-h-11 max-w-full flex-1 cursor-pointer py-1.5 text-left text-body wrap-break-word decoration-border-strong underline-offset-4 hover:underline dense:min-h-9 dense:text-callout",
          out ? "text-text-muted" : "text-text"
        )}
      >
        {item.name}
        {homeMade ? <About item={item} view={view} /> : null}
      </button>
      {item.stock._tag === "Staple" ? (
        <StapleButton item={item} level={item.stock.level} view={view} />
      ) : (
        <AmountControl item={item} view={view} />
      )}
      {view.store.state.conflicts.has(item.id) ? <Conflict item={item} view={view} /> : null}
    </motion.li>
  )
}

/** One card of rows. `columns` flows them into as many columns as fit, ruled apart. */
export const Rows = ({
  items,
  view,
  columns = false
}: {
  readonly items: readonly PantryItem[]
  readonly view: PantryView
  readonly columns?: boolean
}) => (
  <ul
    className={cx(
      "overflow-hidden rounded-tall border border-border bg-surface shadow-card",
      // A line above each row, which at the top of a column falls on the card's own edge.
      columns
        ? "columns-[17rem] gap-x-0 [column-rule:1px_solid_var(--rf-color-border)] [&>li]:shadow-[0_-1px_0_var(--rf-color-border)]"
        : "[&>li+li]:border-t [&>li+li]:border-border"
    )}
  >
    <AnimatePresence initial={false}>
      {/* What was cooked comes first: it is the food that has to be eaten in time. */}
      {[...items]
        .sort((left, right) => Number(Option.isSome(right.homeMade)) - Number(Option.isSome(left.homeMade)))
        .map((item) => (
          <ItemRow key={item.id} item={item} view={view} />
        ))}
    </AnimatePresence>
  </ul>
)
