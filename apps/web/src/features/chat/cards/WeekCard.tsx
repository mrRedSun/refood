import { Meal, type ToolCard } from "@refood/domain"
import { CalendarDays } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { dayName, days, weekRange } from "../../plan/format.ts"
import { CardFrame } from "./CardFrame.tsx"

type WeeklyPlanCard = Extract<ToolCard, { readonly _tag: "WeeklyPlan" }>

/** A week as a small board: seven days across where there is room, down the card where there is not. */
export const WeekCard = ({ card }: { readonly card: WeeklyPlanCard }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  return (
    <CardFrame
      icon={CalendarDays}
      title={words.weekTitle(weekRange(locale, card.weekStart))}
      action={
        <Link
          to="/plan"
          search={{ week: card.weekStart }}
          className="inline-flex min-h-11 items-center px-2 text-callout text-accent underline dense:min-h-9"
        >
          {words.openPlan}
        </Link>
      }
      wide
    >
      {card.slots.length === 0 ? (
        <p className="text-callout text-text-muted">{t.plan.emptyTitle}</p>
      ) : (
        <ol className="grid grid-cols-1 gap-2 @4xl:grid-cols-7">
          {days.map((day) => {
            const slots = Meal.literals.flatMap((meal) =>
              card.slots.filter((slot) => slot.day === day && slot.meal === meal)
            )
            return (
              <li key={day} className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-surface-muted p-2">
                <h4 className="text-footnote font-semibold text-text">{dayName(locale, card.weekStart, day)}</h4>
                {slots.length === 0 ? (
                  <p className="text-footnote text-text-muted">{words.nothingThatDay}</p>
                ) : (
                  <ul className="flex flex-col gap-1.5">
                    {slots.map((slot, index) => (
                      <li key={index} className="flex min-w-0 flex-col rounded-md bg-surface px-2 py-1">
                        <span className="text-caption text-text-muted">
                          {t.plan.meals[slot.meal]} · {t.kitchen.facts.servings(slot.servings)}
                        </span>
                        {Option.match(slot.recipe, {
                          onNone: () => <span className="text-footnote text-text-muted">{t.plan.noRecipe}</span>,
                          onSome: ({ recipeId, title }) => (
                            <Link
                              to="/recipes/$recipeId"
                              params={{ recipeId }}
                              className="flex min-h-11 items-center text-footnote break-words hyphens-auto text-text underline-offset-2 hover:underline dense:min-h-6"
                            >
                              {title}
                            </Link>
                          )
                        })}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </CardFrame>
  )
}
