import type { MemberId, WeekView } from "@refood/domain"
import { Button, CloudOff, cx, Icon, Plus, RotateCcw, Skeleton, useSpring } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { motion } from "motion/react"
import { Fragment, useRef, type RefObject } from "react"
import { createPortal } from "react-dom"
import type { Week } from "../../api/planApi.ts"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { PrepBand } from "../mealPrep/list/PrepBand.tsx"
import { opensAtPreps } from "../mealPrep/model/cookingAhead.ts"
import { useToday } from "../mealPrep/useToday.ts"
import type { RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { DayStrip } from "./DayStrip.tsx"
import { DishCard, Energy } from "./DishCard.tsx"
import { dishesOn, nextDish, openMeals, type PlannedDish } from "./model/dishes.ts"
import { EmptyWeek } from "./EmptyWeek.tsx"
import { dayName, days } from "./format.ts"
import { useRecipeTitle, WeekDialogs, WeekFigures } from "./parts.tsx"
import { PeopleProvider, PersonFilter, viewFor } from "./people.tsx"
import { useDayScroll } from "./useDayScroll.ts"
import { useMealProgress } from "./useMealProgress.ts"
import { useWeek } from "./useWeek.ts"
import { useWeekEditor, type BatchControl } from "./useWeekEditor.ts"
import { hourOf, isToday, standingOf } from "./model/week.ts"

/** Where the phone's plan hangs its parts in the bar that stays at the top. */
export interface PlanChrome {
  readonly header: RefObject<HTMLElement | null>
  /** The place of the strip of days, once the bar is drawn. */
  readonly strip: HTMLElement | null
  readonly batch: BatchControl
  /** Whose week is shown: one Member's, or the whole Household's. */
  readonly person: MemberId | undefined
  readonly onPerson: (person: MemberId | undefined) => void
}

interface Loaded extends PlanChrome {
  readonly week: Week
  readonly view: WeekView
  readonly recipes: readonly RecipeRecord[]
  readonly reload: () => void
}

const Days = ({ week, view: whole, recipes, reload, header, strip, batch, person, onPerson }: Loaded) => {
  const view = viewFor(whole, person)
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { reduced, transition } = useSpring("layout")
  const editor = useWeekEditor(week, reload, batch)
  const titleOf = useRecipeTitle(recipes)
  const { state: loaded } = useRemote(calls.activeMealPreps)
  const preps = loaded._tag === "Ready" ? loaded.value : undefined
  const progressOf = useMealProgress(
    week,
    view.slots.map(({ slot }) => slot),
    preps ?? []
  )
  const byId = new Map(recipes.map((recipe) => [recipe.id, recipe]))
  const recipeOf = (id: Option.Option<RecipeRecord["id"]>) => Option.flatMapNullishOr(id, (value) => byId.get(value))

  const now = new Date()
  const today = days.find((day) => isToday(week, day, now))
  const empty = whole.slots.length === 0
  // Only a meal still to be cooked from the start is offered Cooking Mode.
  const toCook = view.slots.filter(({ slot }) => !slot.eaten && slot.state._tag === "Uncooked")
  const next = today === undefined ? undefined : nextDish(dishesOn(toCook, today), hourOf(now))
  // In the current week the meal preps stand right above today, and the page opens at them while one
  // is still to cook. An empty week opens at its top, where the ways to start it are.
  const band = useRef<HTMLDivElement>(null)
  const todayDate = useToday()
  const prepsFirst = preps !== undefined && opensAtPreps(whole, preps, todayDate)
  const { active, section, goTo } = useDayScroll(empty ? undefined : today, header, {
    element: band,
    first: prepsFirst
  })
  const prepBand = (
    <div ref={band} className="empty:hidden">
      <PrepBand view={whole} preps={preps} wide={false} />
    </div>
  )

  const cook = (servings: PlannedDish["slot"]["servings"], recipeId: RecipeRecord["id"]) => () => {
    void navigate({
      to: "/recipes/$recipeId/cook",
      params: { recipeId },
      search: { servings, lang: locale, plan: week }
    })
  }

  return (
    <PeopleProvider people={whole.people}>
      <div className="flex flex-col gap-6">
        <PersonFilter value={person} onChange={onPerson} className="px-4" />
        {strip === null
          ? null
          : createPortal(
              <DayStrip
                week={week}
                today={today}
                active={active}
                dishes={days.map((day) => dishesOn(view.slots, day).length)}
                onPick={goTo}
              />,
              strip
            )}

        {today === undefined || empty ? prepBand : null}

        {empty ? <EmptyWeek week={week} editor={editor} today={today} className="mx-4" /> : null}

        {days.map((day) => {
          const name = dayName(locale, week, day)
          const standing = standingOf(week, day, now)
          const dishes = dishesOn(view.slots, day)
          const total = view.days[day]
          const open = openMeals(view.slots, day)
          return (
            <Fragment key={day}>
              {day === today && !empty ? prepBand : null}
              <section ref={section(day)} aria-label={name} className="flex flex-col gap-2 px-4">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <h2
                    className={cx(
                      "text-headline first-letter:uppercase",
                      standing === "past" ? "text-text-muted" : "text-text"
                    )}
                  >
                    {name}
                  </h2>
                  {standing === "today" ? (
                    <span className="rounded-tag bg-primary px-2 py-0.5 text-caption font-semibold text-on-primary">
                      {t.plan.today}
                    </span>
                  ) : null}
                  {/* One dish says its own calories, so a day adds up only from two. */}
                  {dishes.length > 1 && total !== undefined ? (
                    <span className="text-footnote tabular-nums text-text-muted">
                      <Energy total={total} />
                    </span>
                  ) : null}
                </div>
                {dishes.length === 0 ? null : (
                  <ul className={cx("grid grid-cols-1 md:grid-cols-2", standing === "today" ? "gap-3" : "gap-2")}>
                    {dishes.map((entry) => {
                      const recipe = recipeOf(entry.slot.recipeId)
                      return (
                        <motion.li
                          key={entry.slot.id}
                          {...(reduced ? {} : { layoutId: `dish-${entry.slot.id}` })}
                          transition={transition}
                        >
                          <DishCard
                            week={week}
                            entry={entry}
                            recipe={recipe}
                            name={titleOf(entry.slot.recipeId)}
                            day={name}
                            shape={standing === "today" ? "hero" : "row"}
                            past={standing === "past"}
                            progress={progressOf(entry.slot)}
                            editor={editor}
                            onCook={Option.match(recipe, {
                              onNone: () => undefined,
                              onSome: ({ id }) => (entry === next ? cook(entry.slot.servings, id) : undefined)
                            })}
                          />
                        </motion.li>
                      )
                    })}
                  </ul>
                )}
                {open.length === 0 ? null : (
                  <div className="flex flex-wrap gap-1.5">
                    {open.map((meal) => (
                      <button
                        key={meal}
                        type="button"
                        aria-label={t.plan.addSlot(t.plan.meals[meal], name)}
                        onClick={() => {
                          editor.setTarget({ _tag: "Add", day, meal, choose: false })
                        }}
                        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-0.5 rounded-control border border-border bg-surface px-1.5 text-footnote font-medium whitespace-nowrap text-text-muted shadow-raised transition-[background-color,transform] hover:bg-surface-muted hover:text-text active:scale-[0.96] active:bg-surface-pressed sm:px-2.5"
                      >
                        <Icon icon={Plus} size={12} />
                        {t.plan.meals[meal]}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            </Fragment>
          )
        })}

        <WeekFigures view={view} titleOf={titleOf} className="px-4 pt-2" />

        <WeekDialogs week={week} recipes={recipes} dishes={whole.slots} editor={editor} />
      </div>
    </PeopleProvider>
  )
}

/** One week's meals. Mount it with the week as its key, so no other week's meals ever show. */
export const WeekPlan = ({ week, ...chrome }: PlanChrome & { readonly week: Week }) => {
  const { t } = useI18n()
  const { view, recipes, retry } = useWeek(week)

  if (view.state._tag === "Failed" || recipes.state._tag === "Failed") {
    const homeless = view.state._tag === "Failed" && view.state.error._tag === "HouseholdRequired"
    return (
      <EmptyState
        icon={CloudOff}
        title={homeless ? t.plan.householdNeeded : t.plan.loadFailed}
        hint={homeless ? t.plan.emptyHint : t.signIn.failedHint}
        action={
          <Button variant="secondary" icon={RotateCcw} onClick={retry}>
            {t.tryAgain}
          </Button>
        }
      />
    )
  }
  if (view.state._tag === "Loading" || recipes.state._tag === "Loading") {
    return (
      <div role="status" aria-label={t.loading} className="flex flex-col gap-3 px-4">
        <Skeleton className="h-52 w-full rounded-sheet" />
        <Skeleton className="h-22 w-full rounded-tall" />
        <Skeleton className="h-22 w-full rounded-tall" />
      </div>
    )
  }
  return <Days week={week} view={view.state.value} recipes={recipes.state.value} reload={view.reload} {...chrome} />
}
