import { mondayOf, type ToolCard } from "@refood/domain"
import { Check, Icon } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { shortDate } from "../../plan/format.ts"
import { CardLink, CardSection } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "MealPrep" }>

/** Cooking ahead at a glance: each dish with the days it is for and where it is kept until then. */
export const MealPrepCard = ({ card }: { readonly card: Card }) => {
  const { t, locale } = useI18n()
  const minutes = useMinutesText()
  const words = t.chatCards.mealPrep
  const first = card.dishes.flatMap(({ days }) => days).toSorted()[0] ?? card.cookOn
  const time = words.time(minutes(card.totalMinutes), minutes(card.handsOnMinutes))
  return (
    <CardSection
      title={card.title}
      summary={[card.archived ? words.archived : words.title, shortDate(locale, card.cookOn), time].join(" · ")}
      action={<CardLink to="/plan" search={{ week: mondayOf(first) }} label={t.chatCards.week.open} />}
    >
      <ul className="flex flex-col">
        {card.dishes.map((dish, index) => (
          <li
            key={`${dish.name}-${String(index)}`}
            className="flex min-h-13 min-w-0 items-center justify-between gap-3 border-t border-border py-1.5"
          >
            <span className="flex min-w-0 flex-col">
              <span className="text-body break-words text-text dense:text-callout">{dish.name}</span>
              <span className="text-footnote text-text-muted">
                {[
                  dish.days.length === 0
                    ? words.noMeal
                    : words.forDays(dish.days.map((day) => shortDate(locale, day)).join("; ")),
                  ...dish.places.map((place) => t.pantry.places[place])
                ].join(" · ")}
              </span>
            </span>
            {dish.finished ? (
              <span className="flex shrink-0 items-center gap-1.5 text-footnote text-text-muted">
                <Icon icon={Check} size={16} />
                {words.cooked}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </CardSection>
  )
}
