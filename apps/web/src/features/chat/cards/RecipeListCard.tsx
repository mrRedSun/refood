import type { ToolCard } from "@refood/domain"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { toPhoto } from "../../recipes/api/RecipeApi.ts"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { DishThumb } from "./DishThumb.tsx"
import { CardSection, Nothing, useCapped } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "RecipeList" }>

/** Saved Recipes: a row each in a narrow column, a shelf of dishes where there is room. */
export const RecipeListCard = ({ card }: { readonly card: Card }) => {
  const { t } = useI18n()
  const minutes = useMinutesText()
  const { shown, toggle } = useCapped(card.recipes, 6)
  return (
    <CardSection title={t.chatCards.recipes.title(card.recipes.length)}>
      {card.recipes.length === 0 ? <Nothing text={t.chatCards.recipes.empty} /> : null}
      <ul className="flex flex-col @lg:grid @lg:grid-cols-3 @lg:gap-x-4 @lg:gap-y-5 @lg:py-1 @2xl:grid-cols-4 @4xl:grid-cols-5 @6xl:grid-cols-6">
        {shown.map((recipe) => (
          <li key={recipe.recipeId} className="min-w-0">
            <Link
              to="/recipes/$recipeId"
              params={{ recipeId: recipe.recipeId }}
              className="group flex min-h-18 items-center gap-3 py-1.5 @lg:flex-col @lg:items-stretch @lg:gap-2 @lg:py-0"
            >
              <DishThumb
                title={recipe.title}
                photo={Option.map(recipe.photo, (photo) => toPhoto(photo).thumbnailUrl)}
                className="size-15 transition-opacity group-hover:opacity-90 @lg:aspect-[4/3] @lg:size-auto"
              />
              <span className="flex min-w-0 flex-col">
                <span className="line-clamp-2 text-body font-semibold break-words text-text group-hover:underline dense:text-callout">
                  {recipe.title}
                </span>
                <span className="text-footnote text-text-muted tabular-nums">
                  {recipe.totalMinutes === undefined
                    ? t.kitchen.facts.servings(recipe.servings)
                    : minutes(recipe.totalMinutes)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {toggle}
    </CardSection>
  )
}
