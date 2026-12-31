import type { RecipeSummary } from "@refood/domain"
import { BookOpen, Button, CookingPot, Icon } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { splitDuration } from "../../cooking/model/duration.ts"
import { toPhoto } from "../../recipes/api/RecipeApi.ts"
import { PhotoCreditStrip } from "../../recipes/views/shared.tsx"
import { AddToPlanSheet, type Planned } from "./AddToPlanSheet.tsx"
import { CardFrame } from "./CardFrame.tsx"

const Found = ({ recipe, onPlan }: { readonly recipe: RecipeSummary; readonly onPlan: () => void }) => {
  const { t } = useI18n()
  const time =
    recipe.totalMinutes === undefined
      ? undefined
      : (({ hours, minutes }) => t.kitchen.cards.total(t.kitchen.cooking.duration(hours, minutes, 0)))(
          splitDuration(recipe.totalMinutes * 60)
        )
  return (
    <li className="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border">
      <div className="relative flex aspect-[4/3] items-center justify-center bg-surface-muted text-text-muted">
        {Option.match(Option.map(recipe.photo, toPhoto), {
          onNone: () => <Icon icon={CookingPot} size={32} />,
          onSome: (photo) => (
            <>
              <img src={photo.thumbnailUrl} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" />
              <PhotoCreditStrip photo={photo} />
            </>
          )
        })}
      </div>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <h4 className="text-callout font-semibold break-words text-text">
          <Link
            to="/recipes/$recipeId"
            params={{ recipeId: recipe.recipeId }}
            className="inline-flex min-h-11 items-center underline-offset-2 hover:underline dense:min-h-9"
          >
            {recipe.title}
          </Link>
        </h4>
        {recipe.description === undefined ? null : (
          <p className="line-clamp-2 text-footnote text-text-muted">{recipe.description}</p>
        )}
        <p className="text-footnote tabular-nums text-text-muted">
          {[time, t.kitchen.facts.servings(recipe.servings)].filter((fact) => fact !== undefined).join(" · ")}
        </p>
        <div className="mt-auto pt-2">
          <Button variant="secondary" onClick={onPlan}>
            {t.kitchen.cards.addToPlan}
          </Button>
        </div>
      </div>
    </li>
  )
}

/** The Recipes a search found, with their photos. */
export const RecipeListCard = ({ recipes }: { readonly recipes: readonly RecipeSummary[] }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  const [planned, setPlanned] = useState<Option.Option<Planned>>(Option.none())
  return (
    <CardFrame icon={BookOpen} title={words.found(recipes.length)} wide>
      {recipes.length === 0 ? (
        <p className="text-callout text-text-muted">{words.foundNone}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3 @5xl:grid-cols-4">
          {recipes.map((recipe) => (
            <Found
              key={recipe.recipeId}
              recipe={recipe}
              onPlan={() => {
                setPlanned(Option.some(recipe))
              }}
            />
          ))}
        </ul>
      )}
      <AddToPlanSheet
        planned={planned}
        onClose={() => {
          setPlanned(Option.none())
        }}
      />
    </CardFrame>
  )
}
