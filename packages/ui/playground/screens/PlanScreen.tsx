import { useState } from "react"
import {
  Button,
  ChangesAppliedCard,
  CheckRow,
  ChefHat,
  IconButton,
  ListGroup,
  ListRow,
  Plus,
  Sheet,
  ShoppingBasket,
  TopBar,
  Undo2,
  cx
} from "../../src/index.ts"
import { batchPrep, plan, recipeById, shopping, weekStart, type ShoppingItem } from "../data.ts"
import type { ScreenProps } from "../shared.tsx"

const today = 2

/** Intl writes Ukrainian weekdays in lower case; a heading starts with a capital. */
const capitalize = (text: string, locale: string): string =>
  text.length === 0 ? text : `${text.charAt(0).toLocaleUpperCase(locale)}${text.slice(1)}`
const itemCount = shopping.reduce((sum, aisle) => sum + aisle.items.length, 0)

/** What the last "Add to Silpo cart" did, shown on the screen with its own Undo, not only in the toast. */
type CartChange =
  | { readonly _tag: "None" }
  | { readonly _tag: "Filled"; readonly items: readonly ShoppingItem[] }
  | { readonly _tag: "Restored"; readonly items: readonly ShoppingItem[] }

export const PlanScreen = ({ t, locale, notify, openRecipe }: ScreenProps) => {
  const [day, setDay] = useState(today)
  const [listOpen, setListOpen] = useState(false)
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set())
  const [cart, setCart] = useState<CartChange>({ _tag: "None" })
  const weekday = new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" })
  const longDate = new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })
  const dateOf = (index: number) => new Date(weekStart.getTime() + index * 86_400_000)
  const slots = plan[day] ?? []
  const toBuy = itemCount - checked.size

  const undoCart = () => {
    setCart((current) => (current._tag === "Filled" ? { _tag: "Restored", items: current.items } : current))
    notify({ message: t.plan.cartRestored })
  }

  return (
    <div>
      <TopBar
        large
        title={t.plan.title}
        trailing={
          <IconButton
            icon={ShoppingBasket}
            label={t.plan.shoppingTitle}
            onClick={() => {
              setListOpen(true)
            }}
          />
        }
      />
      <div className="flex flex-col gap-6 px-4 pb-8">
        <div role="group" aria-label={t.plan.title} className="grid grid-cols-7 gap-1">
          {Array.from({ length: 7 }, (_, index) => {
            const date = dateOf(index)
            const selected = index === day
            return (
              <button
                key={index}
                type="button"
                aria-pressed={selected}
                aria-label={longDate.format(date)}
                onClick={() => {
                  setDay(index)
                }}
                className={cx(
                  "flex min-h-14 flex-col items-center justify-center rounded-lg transition-colors duration-150",
                  selected ? "bg-primary text-on-primary" : "text-text hover:bg-surface-muted"
                )}
              >
                <span className={cx("text-caption", selected ? "text-on-primary" : "text-text-muted")}>
                  {weekday.format(date)}
                </span>
                <span className="text-headline tabular-nums">{date.getUTCDate()}</span>
                <span
                  aria-hidden="true"
                  className={cx(
                    "mt-0.5 size-1 rounded-full",
                    index === today ? (selected ? "bg-on-primary" : "bg-accent") : "bg-transparent"
                  )}
                />
              </button>
            )
          })}
        </div>

        <ListGroup heading={capitalize(longDate.format(dateOf(day)), locale)}>
          {slots.map((slot) => {
            const recipe = slot.recipeId === undefined ? undefined : recipeById(slot.recipeId)
            return recipe === undefined ? (
              <ListRow
                key={slot.meal}
                icon={Plus}
                title={t.plan.meals[slot.meal]}
                description={t.plan.emptySlot}
                onPress={() => undefined}
              />
            ) : (
              <ListRow
                key={slot.meal}
                icon={recipe.icon}
                title={recipe.title[locale]}
                description={`${t.plan.meals[slot.meal]} · ${t.recipes.servings(slot.servings ?? recipe.servings)}`}
                onPress={() => {
                  openRecipe(recipe.id)
                }}
              />
            )
          })}
        </ListGroup>

        <ListGroup heading={t.plan.batchPrep}>
          {batchPrep.map((task) => (
            <ListRow key={task.title.en} icon={ChefHat} title={task.title[locale]} description={task.detail[locale]} />
          ))}
        </ListGroup>

        <Button
          size="lg"
          variant="secondary"
          icon={ShoppingBasket}
          fullWidth
          onClick={() => {
            setListOpen(true)
          }}
        >
          {t.plan.shoppingList(toBuy)}
        </Button>

        {cart._tag === "None" ? null : (
          <ChangesAppliedCard
            title={t.plan.cartFilled(cart.items.length)}
            changes={cart.items.map((item) => ({
              kind: "added",
              text: `${item.name[locale]} · ${item.amount[locale]}`
            }))}
            kindLabels={t.chat.changeKinds}
            undoLabel={t.plan.undo}
            undoneLabel={t.plan.cartRestored}
            undone={cart._tag === "Restored"}
            onUndo={undoCart}
          />
        )}
      </div>

      <Sheet
        open={listOpen}
        onClose={() => {
          setListOpen(false)
        }}
        title={t.plan.shoppingTitle}
        closeLabel={t.close}
        footer={
          <div className="flex flex-col gap-2">
            <Button
              size="lg"
              fullWidth
              disabled={toBuy === 0}
              onClick={() => {
                setListOpen(false)
                setCart({
                  _tag: "Filled",
                  items: shopping.flatMap((aisle) => aisle.items).filter((item) => !checked.has(item.id))
                })
                notify({
                  message: t.plan.cartFilled(toBuy),
                  actionLabel: t.plan.undo,
                  actionIcon: Undo2,
                  onAction: undoCart
                })
              }}
            >
              {t.plan.fillCart}
            </Button>
            <p className="text-center text-footnote text-text-muted">{t.plan.noCheckout}</p>
          </div>
        }
      >
        <div className="flex flex-col gap-5">
          {shopping.map((aisle) => (
            <section key={aisle.aisle.en} className="flex flex-col">
              <h3 className="pb-1 text-footnote font-medium text-text-muted">{aisle.aisle[locale]}</h3>
              <div className="-mx-4 divide-y divide-border">
                {aisle.items.map((item) => (
                  <CheckRow
                    key={item.id}
                    title={item.name[locale]}
                    description={item.amount[locale]}
                    checked={checked.has(item.id)}
                    onChange={(value) => {
                      setChecked((current) => {
                        const next = new Set(current)
                        if (value) next.add(item.id)
                        else next.delete(item.id)
                        return next
                      })
                    }}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      </Sheet>
    </div>
  )
}
