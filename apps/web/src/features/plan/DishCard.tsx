import { energyFigure, uncountedLines, type Meal, type MealSlot } from "@refood/domain"
import {
  ArrowLeftRight,
  CalendarDays,
  Check,
  CookingPot,
  cx,
  PhotoFoot,
  Trash2,
  User,
  Users,
  type MenuItem
} from "@refood/ui"
import { Option } from "effect"
import type { MacroTotalView, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { Dish, DishPicture } from "./Dish.tsx"
import type { PlannedDish } from "./model/dishes.ts"
import { hasActions, hasMadeAhead, hasStatus, MadeAhead, MealActions, MealStatus } from "./MealProgress.tsx"
import { MoreButton } from "./MoreButton.tsx"
import { EatersBadge, usePeople } from "./people.tsx"
import type { MealProgress } from "./useMealProgress.ts"
import { useOpenFinish } from "./useOpenFinish.ts"
import type { WeekEditor } from "./useWeekEditor.ts"

/** A day's or a dish's calories for one person, and how many ingredients the figure lacks. */
export const Energy = ({ total }: { readonly total: MacroTotalView }) => {
  const { t, locale } = useI18n()
  return (
    <>
      {Option.match(energyFigure(locale, total), {
        onNone: () => null,
        onSome: (figure) => (
          <span>
            {figure} {t.kitchen.facts.kcalPerPerson}
          </span>
        )
      })}
      {uncountedLines(total) === 0 ? null : (
        <span className="block opacity-80">{t.kitchen.facts.notCounted(uncountedLines(total))}</span>
      )}
    </>
  )
}

/** The quiet line under a dish's name: servings, then calories. */
const Facts = ({
  slot,
  macros,
  meal,
  stacked = false,
  className
}: {
  readonly slot: MealSlot
  readonly macros: Option.Option<MacroTotalView>
  /** Said first, where nothing around the dish says which meal it is. */
  readonly meal?: Meal
  /** One fact a line, in a column of the week board, which is read from a desk. */
  readonly stacked?: boolean
  readonly className?: string
}) => {
  const { t } = useI18n()
  const line = stacked ? "block" : undefined
  const between = stacked ? null : " · "
  return (
    <span
      id={`slot-${slot.id}`}
      className={cx("block tabular-nums", stacked ? "text-callout" : "text-footnote", className)}
    >
      <EatersBadge eaters={slot.eatenBy} className={cx("mr-1.5 align-middle", stacked && "mb-0.5 flex")} />
      {meal === undefined ? null : (
        <>
          <span className={line}>{t.plan.meals[meal]}</span>
          {between}
        </>
      )}
      <span className={line}>{t.plan.servingsCount(slot.servings)}</span>
      {Option.match(macros, {
        onNone: () => null,
        onSome: (total) => (
          <>
            {between}
            <span className={line}>
              <Energy total={total} />
            </span>
          </>
        )
      })}
    </span>
  )
}

export interface DishCardProps {
  readonly week: Week
  readonly entry: PlannedDish
  readonly recipe: Option.Option<RecipeRecord>
  /** The dish's name. */
  readonly name: string
  readonly day: string
  /** `hero` is today's photo card, `row` a line of another day, `tile` a square of the week's board. */
  readonly shape: "hero" | "row" | "tile"
  /** A day that is over steps back. */
  readonly past?: boolean
  readonly progress: MealProgress
  readonly editor: WeekEditor
  /** Starts cooking it: offered on the next dish of today. */
  readonly onCook?: (() => void) | undefined
}

/** A planned dish with its photo, its facts and the menu that changes it. */
export const DishCard = ({
  week,
  entry: { slot, macros },
  recipe,
  name,
  day,
  shape,
  past = false,
  progress,
  editor,
  onCook
}: DishCardProps) => {
  const { t } = useI18n()
  const { open: openFinish } = useOpenFinish()
  const meal = t.plan.meals[slot.meal]
  const names = { open: t.plan.openSlot(meal, day, name), choose: t.plan.chooseDish(meal, day) }
  const swap = () => {
    editor.setTarget({ _tag: "Swap", slot })
  }
  const people = usePeople()
  const items: readonly MenuItem[] = [
    { label: t.plan.swap, icon: ArrowLeftRight, onSelect: swap },
    ...(people.length < 2
      ? []
      : [
          {
            label: t.plan.forWhom,
            icon: User,
            onSelect: () => {
              editor.setTarget({ _tag: "Eaters", slot })
            }
          }
        ]),
    {
      label: t.plan.servings,
      icon: Users,
      onSelect: () => {
        editor.setTarget({ _tag: "Servings", slot })
      }
    },
    {
      label: t.plan.move,
      icon: CalendarDays,
      onSelect: () => {
        editor.setTarget({ _tag: "Move", slot })
      }
    },
    ...(Option.isNone(slot.recipeId)
      ? []
      : [
          {
            label: slot.eaten ? t.plan.notEaten : t.plan.markAsEaten,
            icon: Check,
            onSelect: () => {
              editor.mark(slot, { eaten: !slot.eaten }, slot.eaten ? t.plan.unmarkedEaten : t.plan.markedEaten)
            }
          },
          ...(slot.state._tag === "Prepped" && !slot.eaten
            ? [
                {
                  label: t.plan.finish,
                  icon: CookingPot,
                  onSelect: () => {
                    openFinish(slot.id)
                  }
                }
              ]
            : []),
          {
            label: t.plan.whatsDone,
            icon: CookingPot,
            onSelect: () => {
              editor.setTarget({ _tag: "State", slot })
            }
          }
        ]),
    {
      label: t.plan.remove,
      icon: Trash2,
      onSelect: () => {
        editor.clear(slot)
      }
    }
  ]
  const dish = {
    week,
    slot,
    recipe,
    names,
    describedBy: `slot-${slot.id} state-${slot.id}`,
    onChoose: swap
  }
  const menu = t.plan.editSlot(meal, day, name)
  const status = {
    id: `state-${slot.id}`,
    slot,
    content: Option.map(recipe, ({ content }) => content),
    progress
  }
  const actions = { slot, name, progress, editor }
  const dimmed = past || slot.eaten

  switch (shape) {
    case "hero":
      return (
        <article className="overflow-hidden rounded-sheet bg-surface shadow-card [clip-path:inset(0_round_var(--rf-radius-sheet))]">
          <div className="relative isolate h-[clamp(11rem,26dvh,15rem)] text-on-photo">
            <Dish {...dish} className="absolute inset-0 flex cursor-pointer flex-col justify-end text-left">
              <DishPicture
                recipe={recipe}
                name={name}
                className={cx("absolute inset-0 -z-20", slot.eaten && "opacity-70 saturate-50")}
              />
              <PhotoFoot
                shaded={Option.isSome(Option.flatMap(recipe, ({ photo }) => photo))}
                className={cx("px-4 pb-3.5", onCook !== undefined && "pr-32")}
              >
                <span data-hero="title" className="line-clamp-2 text-section break-words">
                  {name}
                </span>
                <Facts slot={slot} macros={macros} />
              </PhotoFoot>
            </Dish>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-4 left-4 rounded-tag border border-photo-rim bg-photo-button px-2.5 py-1 text-footnote font-semibold backdrop-blur-sm"
            >
              {meal}
            </span>
            <MoreButton label={menu} items={items} onPhoto className="absolute top-3 right-3" />
            {onCook === undefined ? null : (
              <button
                type="button"
                onClick={onCook}
                className="absolute right-2 bottom-2 inline-flex h-12 cursor-pointer items-center rounded-tall bg-photo-action px-5 text-callout font-semibold text-on-photo-action shadow-floating transition-transform active:scale-[0.97]"
              >
                {t.plan.cook}
              </button>
            )}
          </div>
          {hasStatus(slot, progress) || hasActions(slot, progress) || hasMadeAhead(slot, progress) ? (
            <div className="flex items-center gap-x-4 gap-y-2 rounded-b-sheet border border-t-0 border-border px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <MealStatus {...status} />
                <MadeAhead slot={slot} progress={progress} />
              </span>
              <MealActions {...actions} className="shrink-0" />
            </div>
          ) : null}
        </article>
      )
    case "row":
      return (
        <article className="flex h-full flex-col rounded-xl border border-border bg-surface shadow-card">
          <div className="flex flex-1 items-center gap-1 pr-1">
            <Dish
              {...dish}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 self-stretch rounded-xl p-2 text-left transition-colors hover:bg-surface-muted active:bg-surface-pressed"
            >
              <DishPicture
                recipe={recipe}
                name={name}
                className={cx("size-18 shrink-0 rounded-tall", dimmed && "opacity-70 saturate-50")}
              />
              <span className="flex min-w-0 flex-col">
                <span
                  data-hero="title"
                  className={cx("text-callout font-semibold break-words", dimmed ? "text-text-muted" : "text-text")}
                >
                  {name}
                </span>
                <Facts slot={slot} macros={macros} meal={slot.meal} className="text-text-muted" />
                <MealStatus {...status} className="mt-1" />
              </span>
            </Dish>
            <MoreButton label={menu} items={items} />
          </div>
          {/* A link can't stand inside the dish's own, so this one sits under its text column. */}
          <MadeAhead slot={slot} progress={progress} className="-mt-2 mr-3 mb-2.5 ml-23" />
          <MealActions {...actions} className="justify-end px-2 pb-2" />
        </article>
      )
    case "tile":
      return (
        <article className="flex flex-1 flex-col rounded-xl border border-border bg-surface shadow-card transition-shadow hover:shadow-floating">
          <Dish
            {...dish}
            title={name}
            className="flex flex-1 cursor-pointer flex-col gap-1.5 rounded-xl p-1.5 text-left active:cursor-grabbing"
          >
            <DishPicture
              recipe={recipe}
              name={name}
              className={cx("aspect-[4/3] w-full shrink-0 rounded-tall", dimmed && "opacity-70 saturate-50")}
            />
            <span
              data-hero="title"
              className={cx(
                "line-clamp-5 px-1 text-callout font-semibold break-words hyphens-auto",
                dimmed ? "text-text-muted" : "text-text"
              )}
            >
              {name}
            </span>
            <MealStatus {...status} column className="px-1" />
          </Dish>
          <MadeAhead slot={slot} progress={progress} className="mx-2.5 mb-1.5" />
          <MealActions {...actions} className="flex-col px-1.5 pb-1 [&>button]:px-1" />
          {/* In a narrow column the menu takes a line of its own, so the facts keep their words whole. */}
          <div className="flex flex-wrap items-end justify-end gap-x-1 pr-1 pb-1 pl-2.5">
            <Facts slot={slot} macros={macros} stacked className="min-w-0 grow basis-20 pb-1 text-text-muted" />
            <MoreButton label={menu} items={items} />
          </div>
        </article>
      )
  }
}
