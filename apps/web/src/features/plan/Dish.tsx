import type { MealSlot } from "@refood/domain"
import { cx, DishArt, Ellipsis, IconButton } from "@refood/ui"
import { Link, useRouter } from "@tanstack/react-router"
import { Option } from "effect"
import type { ReactNode } from "react"
import type { Week } from "../../api/planApi.ts"
import { useKept } from "../../app/transitions/kept.tsx"
import { leaveFrom, travelMark } from "../../app/transitions/travel.ts"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"

/** A dish's photo, or the colour and steam that stand in for one. */
export const DishPicture = ({
  recipe,
  name,
  className
}: {
  readonly recipe: Option.Option<RecipeRecord>
  readonly name: string
  readonly className: string
}) => (
  <span data-hero="photo" className={cx("block overflow-hidden bg-surface-muted", className)}>
    {Option.match(
      Option.flatMap(recipe, ({ photo }) => photo),
      {
        onNone: () => <DishArt name={name} className="size-full" />,
        onSome: ({ thumbnailUrl }) => (
          <img src={thumbnailUrl} alt="" draggable={false} className="size-full object-cover" />
        )
      }
    )}
  </span>
)

export interface DishProps {
  readonly week: Week
  readonly slot: MealSlot
  /** None for a meal without a Recipe, or whose Recipe is gone. */
  readonly recipe: Option.Option<RecipeRecord>
  readonly names: { readonly open: string; readonly change: string }
  readonly describedBy: string
  readonly title?: string
  readonly onChange: () => void
  readonly className: string
  /** Places the button that changes the meal. */
  readonly changeClassName: string
  readonly children: ReactNode
}

/**
 * A planned dish: a link to its Recipe at the servings planned, beside a button that changes the
 * meal. Without a Recipe to open, the whole dish is that button.
 */
export const Dish = ({
  week,
  slot,
  recipe,
  names,
  describedBy,
  title,
  onChange,
  className,
  changeClassName,
  children
}: DishProps) => {
  const router = useRouter()
  const kept = useKept()
  const key = `slot-${slot.id}`
  return Option.match(recipe, {
    onNone: () => (
      <button
        type="button"
        aria-label={names.change}
        aria-describedby={describedBy}
        title={title}
        onClick={onChange}
        className={className}
      >
        {children}
      </button>
    ),
    onSome: ({ id, content, photo }) => (
      <>
        <Link
          to="/recipes/$recipeId"
          params={{ recipeId: id }}
          search={{ servings: slot.servings, plan: week }}
          aria-label={names.open}
          aria-describedby={describedBy}
          title={title}
          data-travel={travelMark(key)}
          onClick={(event) => {
            leaveFrom(key, router.state.location.href, event.currentTarget)
            kept?.previews.set(id, { content, photo })
          }}
          className={className}
        >
          {children}
        </Link>
        <IconButton
          icon={Ellipsis}
          label={names.change}
          variant="filled"
          onClick={onChange}
          className={cx("dense:size-11", changeClassName)}
        />
      </>
    )
  })
}
