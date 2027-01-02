// Every MealPrep: those to come, and the earlier ones, which stay quiet.
import type { MealPrepSummary } from "@refood/domain"
import { Button, ChefHat, ChevronLeft, ChevronRight, CookingPot, cx, Icon, IconButton } from "@refood/ui"
import { Link, useNavigate } from "@tanstack/react-router"
import { calls } from "../../../api/WebApi.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useChefDraft } from "../../chat/useChefDraft.ts"
import { weekRange } from "../../plan/format.ts"
import { weekOf } from "../../plan/model/week.ts"
import { dayInSentence } from "../format.ts"
import { DishMark } from "../parts.tsx"
import { mealPrepPath } from "../paths.ts"
import { Loading, LoadFailed } from "../states.tsx"
import { useShape } from "../useShape.ts"
import { sessionsOf } from "../model/cookingAhead.ts"
import { WeekMap } from "./CookingAhead.tsx"
import { useStandingText } from "./standing.ts"

const Item = ({
  prep,
  quiet,
  part
}: {
  readonly prep: MealPrepSummary
  readonly quiet: boolean
  readonly part?: { readonly number: number; readonly of: number } | undefined
}) => {
  const { t, locale } = useI18n()
  const standing = useStandingText()
  return (
    <li className="border-b border-border last:border-b-0">
      <Link
        to={mealPrepPath}
        params={{ mealPrepId: prep.id }}
        className={cx("flex items-center gap-4", quiet ? "min-h-14 py-2.5" : "py-4")}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={cx("text-text-muted first-letter:uppercase", quiet ? "text-footnote" : "text-callout")}>
            {part === undefined
              ? dayInSentence(locale, prep.cookOn)
              : `${dayInSentence(locale, prep.cookOn)} · ${t.mealPrep.part(part.number, part.of)}`}
          </span>
          <span className={cx("text-text", quiet ? "text-callout" : "text-title")}>{prep.title}</span>
          <span className={cx("text-text-muted", quiet ? "text-footnote" : "text-callout")}>{standing(prep)}</span>
          {quiet ? null : (
            <span className="flex flex-wrap gap-x-4 gap-y-1.5 pt-2 text-callout text-text">
              {prep.dishes.map(({ name }, dish) => (
                <span key={dish} className="inline-flex items-center gap-2">
                  <DishMark dish={dish} name={name} size="sm" />
                  {name}
                </span>
              ))}
            </span>
          )}
        </span>
        <Icon icon={ChevronRight} size={20} className="shrink-0 text-text-muted" />
      </Link>
    </li>
  )
}

const usePlanNew = () => {
  const { t, locale } = useI18n()
  const draft = useChefDraft()
  return () => {
    draft(t.mealPrep.planDraft(weekRange(locale, weekOf(new Date()))))
  }
}

const Upcoming = () => {
  const { t } = useI18n()
  const planNew = usePlanNew()
  const { state, reload } = useRemote(calls.activeMealPreps)
  const week = weekOf(new Date())
  if (state._tag === "Loading") return <Loading />
  if (state._tag === "Failed") return <LoadFailed error={state.error} onRetry={reload} />
  return state.value.length === 0 ? (
    <EmptyState
      icon={CookingPot}
      title={t.mealPrep.empty}
      hint={t.mealPrep.emptyHint}
      action={
        <Button icon={ChefHat} onClick={planNew}>
          {t.mealPrep.plan}
        </Button>
      }
    />
  ) : (
    <section aria-label={t.mealPrep.upcoming} className="flex flex-col gap-6">
      <WeekMap sessions={sessionsOf(state.value, week)} weekStart={week} />
      <ul>
        {sessionsOf(state.value, week).map(({ prep, part }) => (
          <Item key={prep.id} prep={prep} part={part} quiet={false} />
        ))}
      </ul>
    </section>
  )
}

/** Shown once there is something in it. */
const Archive = ({ className }: { readonly className: string }) => {
  const { t } = useI18n()
  const { state } = useRemote(calls.archivedMealPreps)
  return state._tag !== "Ready" || state.value.length === 0 ? null : (
    <section aria-label={t.mealPrep.archive} className={className}>
      <h2 className="text-headline text-text-muted">{t.mealPrep.archive}</h2>
      <ul>
        {state.value.map((prep) => (
          <Item key={prep.id} prep={prep} quiet />
        ))}
      </ul>
    </section>
  )
}

export const MealPrepsScreen = () => {
  const { t } = useI18n()
  const navigate = useNavigate()
  const planNew = usePlanNew()
  const shape = useShape()
  const toPlan = () => {
    void navigate({ to: "/plan" })
  }
  return shape === "wide" ? (
    <DesktopScreen
      body="flow"
      toolbar={
        <Toolbar
          title={t.mealPrep.title}
          leading={<IconButton icon={ChevronLeft} label={t.mealPrep.toPlan} onClick={toPlan} />}
        >
          <Button icon={ChefHat} className="ml-auto" onClick={planNew}>
            {t.mealPrep.plan}
          </Button>
        </Toolbar>
      }
    >
      <div className="flex flex-1">
        <div className="flex min-w-0 flex-1 flex-col px-5 py-2">
          <Upcoming />
        </div>
        <Archive className="w-80 shrink-0 bg-surface-muted px-6 py-6 xl:w-96 xl:px-8" />
      </div>
    </DesktopScreen>
  ) : (
    <div className={shape === "upright" ? "px-10" : "px-5"}>
      <header className="flex items-center gap-3 pt-[calc(env(safe-area-inset-top)+1rem)] pb-3">
        <IconButton size="lg" variant="filled" icon={ChevronLeft} label={t.mealPrep.toPlan} onClick={toPlan} />
        <h1 className="min-w-0 flex-1 text-section text-text">{t.mealPrep.title}</h1>
        <IconButton size="lg" icon={ChefHat} label={t.mealPrep.plan} onClick={planNew} />
      </header>
      <Upcoming />
      <Archive className="pt-10 pb-8" />
    </div>
  )
}
