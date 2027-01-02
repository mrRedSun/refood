import { addDays, dateInWords, type PantryItem } from "@refood/domain"
import { BookOpen, Button, CalendarDays, cx } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../i18n/I18n.tsx"
import { shortDate } from "../plan/format.ts"
import type { Words } from "./model/words.ts"
import { isPast, mealsFor, type PlannedMeal } from "./model/homeMade.ts"
import { stockText } from "./model/words.ts"
import type { PantryView } from "./usePantryView.ts"

/** "Dinner, Mon, Jan 4". */
export const mealName = ({ locale, t }: Words, { weekStart, slot }: PlannedMeal): string =>
  t.plan.slotTitle(t.plan.meals[slot.meal], shortDate(locale, addDays(weekStart, slot.day)))

/** How long a food keeps, said as past once it is. */
export const keepsText = ({ locale, t }: Words, item: PantryItem): Option.Option<string> =>
  Option.map(
    Option.flatMap(item.homeMade, ({ bestBefore }) => bestBefore),
    (date) => {
      const say = isPast(date, new Date().toLocaleDateString("sv"))
        ? t.pantry.home.wasGoodUntil
        : t.pantry.home.goodUntil
      return say(dateInWords(locale, date))
    }
  )

/** One food made at home in full: how long it keeps, what it is for, and how to use it. */
export const HomeMadeDetail = ({ item, view }: { readonly item: PantryItem; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const words = { t, locale }
  const home = t.pantry.home
  const { meals, recipes } = view.meals
  const made = Option.getOrUndefined(item.homeMade)
  if (made === undefined) return null
  const planned = Option.map(meals, (all) => mealsFor(item.id, all))
  const recipe = Option.flatMap(made.recipeId, (id) =>
    Option.fromUndefinedOr(recipes.find((candidate) => candidate.id === id))
  )
  const rows: readonly (readonly [string, string])[] = [
    [t.pantry.amount, stockText(words, item.stock)],
    [t.pantry.place, t.pantry.places[item.place]],
    ...Option.toArray(Option.map(made.madeOn, (date) => [home.made, dateInWords(locale, date)] as const)),
    ...Option.toArray(Option.map(made.bestBefore, (date) => [home.keeps, dateInWords(locale, date)] as const)),
    ...Option.toArray(
      Option.map(planned, (all) => {
        const text =
          all.length === 0 ? home.free : all.map((meal) => `${mealName(words, meal)} · ${meal.dish}`).join("; ")
        return [home.planned, text] as const
      })
    )
  ]
  const past = Option.exists(made.bestBefore, (date) => isPast(date, new Date().toLocaleDateString("sv")))
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-body">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-text-muted">{name}</dt>
            <dd
              className={cx(
                "break-words first-letter:uppercase",
                past && name === home.keeps ? "text-danger" : "text-text"
              )}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {Option.match(made.description, {
        onNone: () => null,
        onSome: (text) => <p className="text-body break-words text-text">{text}</p>
      })}
      {Option.match(made.howToUse, {
        onNone: () => null,
        onSome: (text) => (
          <div>
            <h3 className="text-headline text-text">{home.howToUse}</h3>
            <p className="mt-1.5 text-body break-words text-text">{text}</p>
          </div>
        )
      })}
      {view.meals.failed ? (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-footnote text-text">
            {t.plan.loadFailed}
          </p>
          <Button variant="secondary" onClick={view.meals.reload}>
            {t.tryAgain}
          </Button>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 dense:flex-row dense:flex-wrap">
        {item.stock._tag === "Measured" && Option.isSome(meals) ? (
          <Button
            size="lg"
            icon={CalendarDays}
            disabled={!view.online}
            onClick={() => {
              view.use(item)
            }}
          >
            {home.useInMeal}
          </Button>
        ) : null}
        {Option.match(recipe, {
          onNone: () => null,
          onSome: ({ id }) => (
            <Link
              to="/recipes/$recipeId"
              params={{ recipeId: id }}
              className="flex min-h-12 items-center justify-center gap-2 rounded-tall border border-border-strong px-5 text-body font-semibold text-text hover:bg-surface-muted dense:min-h-9 dense:rounded-control dense:px-3.5 dense:text-callout"
            >
              <BookOpen aria-hidden="true" size={18} />
              {home.openRecipe}
            </Link>
          )
        })}
        <Button
          variant="secondary"
          size="lg"
          onClick={() => {
            view.edit(item)
          }}
        >
          {home.editFood}
        </Button>
      </div>
    </div>
  )
}
