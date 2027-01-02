import {
  ingredientKey,
  mealLines,
  scaleRecipe,
  type Ingredient,
  type MealSlot,
  type MealState,
  type PantryItem,
  type RecipeContent,
  type RecipeStep
} from "@refood/domain"
import {
  Button,
  Check,
  ChevronLeft,
  cx,
  Icon,
  IconButton,
  makeSiblingsInert,
  Refrigerator,
  RotateCcw,
  Skeleton,
  TimerRing
} from "@refood/ui"
import { Effect, Option } from "effect"
import { useEffect, useId, useMemo, useRef, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useRemote } from "../../api/useRemote.ts"
import { useLayout } from "../../app/layout.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { cueOf, stepDurations } from "../cooking/model/session.ts"
import { useWakeLock } from "../cooking/useWakeLock.ts"
import { usePantryStore } from "../pantry/PantryStore.tsx"
import { stockText } from "../pantry/model/words.ts"
import { recipeCalls, type RecipeRecord } from "../recipes/api/RecipeApi.ts"
import { formatAmount } from "../recipes/model/amounts.ts"
import { HeatLine, StepNotes, StepSentence, useStepLength, useTimerLabels } from "../recipes/parts/Method.tsx"
import { useChosen } from "../recipes/parts/useChosen.ts"
import { amountOfFood } from "./format.ts"
import { finishingMinutes } from "./progress.ts"
import { StateMark } from "./StateMark.tsx"
import { useFinishingTimers } from "./useFinishingTimers.ts"

/** A meal that has finishing steps left. */
export type PreppedSlot = MealSlot & { readonly state: Extract<MealState, { readonly _tag: "Prepped" }> }

export const isPrepped = (slot: MealSlot): slot is PreppedSlot => slot.state._tag === "Prepped"

export interface FinishingProps {
  readonly slot: PreppedSlot
  /** None when the Recipe is gone; the steps still say what to do. */
  readonly recipe: Option.Option<RecipeRecord>
  readonly name: string
  readonly saving: boolean
  readonly onEaten: () => void
  readonly onClose: () => void
}

/** The whole screen, over the plan: focus stays inside and comes back where it was on the way out. */
const FullScreen = ({
  titleId,
  onClose,
  children
}: {
  readonly titleId: string
  readonly onClose: () => void
  readonly children: ReactNode
}) => {
  const overlay = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = document.documentElement
    const overflow = root.style.overflow
    root.style.overflow = "hidden"
    const restoreInert = overlay.current === null ? undefined : makeSiblingsInert(overlay.current)
    const previous = document.activeElement
    overlay.current?.focus()
    return () => {
      root.style.overflow = overflow
      restoreInert?.()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  return createPortal(
    <div
      ref={overlay}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose()
      }}
      className="fixed inset-0 z-40 overflow-y-auto overscroll-contain bg-surface text-text outline-none"
    >
      {children}
    </div>,
    document.body
  )
}

/** The Recipe text the finishing steps were written for, which may be older than the current one. */
const useStepsContent = (recipe: RecipeRecord, revisionId: PreppedSlot["state"]["revisionId"]) => {
  const current = recipe.revisionId === revisionId
  const query = useMemo(() => (current ? Effect.succeed([]) : recipeCalls.history(recipe.id)), [current, recipe.id])
  const { state, reload } = useRemote(query)
  if (current) return { _tag: "Ready" as const, content: Option.some(recipe.content) }
  switch (state._tag) {
    case "Loading":
      return { _tag: "Loading" as const }
    case "Failed":
      return { _tag: "Failed" as const, reload }
    case "Ready":
      return {
        _tag: "Ready" as const,
        content: Option.flatMap(
          Option.fromUndefinedOr(state.value.find(({ id }) => id === revisionId)),
          ({ content }) => content
        )
      }
  }
}

/** Each ingredient's name once, with every amount of it the finishing still takes. */
const byName = (lines: readonly Ingredient[]) => {
  const grouped = new Map<string, readonly Ingredient[]>()
  for (const line of lines) {
    const key = ingredientKey(line.name)
    grouped.set(key, [...(grouped.get(key) ?? []), line])
  }
  return [...grouped.values()]
}

const Heading = ({ children }: { readonly children: ReactNode }) => (
  <h2 className="flex items-center gap-2.5 text-headline text-text">{children}</h2>
)

/** What to take from the Pantry, where it was set aside, and what else is needed. */
const Needs = ({
  slot,
  recipe,
  content
}: {
  readonly slot: PreppedSlot
  readonly recipe: Option.Option<RecipeRecord>
  readonly content: Option.Option<RecipeContent>
}) => {
  const { t, locale } = useI18n()
  const { state, refresh } = usePantryStore()
  const setAside = slot.reserved.length > 0
  useEffect(() => {
    if (setAside) refresh()
  }, [setAside, refresh])
  const items: readonly PantryItem[] = state.items._tag === "Ready" ? state.items.value : []
  const taken = slot.reserved.flatMap(({ pantryItemId, amount }) => {
    const item = items.find((candidate) => candidate.id === pantryItemId)
    return item === undefined ? [] : [{ item, amount }]
  })
  const takenNames = new Set(taken.map(({ item }) => ingredientKey(item.name)))
  const lines = Option.getOrElse(
    mealLines(
      { ...slot, eaten: false },
      () => Option.map(recipe, ({ content: own }) => ({ content: own, macroOverride: Option.none() })),
      () => content
    ),
    () => []
  ).filter((line) => !takenNames.has(ingredientKey(line.name)))

  return (
    <div className="flex flex-col gap-6">
      {taken.length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <Heading>
            <Icon icon={Refrigerator} size={20} className="text-accent" />
            {t.plan.finishing.fromPantry}
          </Heading>
          <ul className="flex flex-col gap-2">
            {taken.map(({ item, amount }) => (
              <li key={item.id} className="flex flex-col">
                <span className="text-title break-words">
                  {amountOfFood(stockText({ locale, t }, { _tag: "Measured", amount }), item.name)}
                </span>
                <span className="text-callout text-text-muted">{t.pantry.places[item.place]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {lines.length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <Heading>{t.plan.finishing.alsoNeed}</Heading>
          <ul
            lang={Option.getOrUndefined(Option.map(content, (value) => value.locale))}
            className="flex flex-col gap-1"
          >
            {byName(lines).map((group) => (
              <li key={group[0]?.name} className="text-step font-normal break-words">
                <span className="font-semibold tabular-nums">
                  {group
                    .flatMap((line) => Option.toArray(line.amount))
                    .map((amount) => formatAmount(t, locale, amount))
                    .join(" + ")}
                </span>{" "}
                {group[0]?.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

/** The finishing steps in order, each with the timers it names. */
const Steps = ({
  slot,
  name,
  content,
  steps
}: {
  readonly slot: PreppedSlot
  readonly name: string
  /** The Recipe the steps are read against, its ingredients scaled to the meal. */
  readonly content: RecipeContent
  readonly steps: readonly RecipeStep[]
}) => {
  const { t } = useI18n()
  const chosen = useChosen()
  const labels = useTimerLabels()
  const length = useStepLength()
  const timers = useFinishingTimers({
    slotId: slot.id,
    revisionId: slot.state.revisionId,
    stepCount: steps.length,
    servings: slot.servings,
    name,
    cues: steps.map(cueOf),
    over: slot.eaten
  })
  return (
    <ol aria-label={t.plan.finishing.steps} className="border-t-2 border-text">
      {steps.map((step, position) => (
        <li key={position} className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-border py-4">
          <div className="flex min-w-0 flex-1 basis-64 gap-3">
            <span aria-hidden="true" className="text-title text-accent tabular-nums">
              {position + 1}
            </span>
            <div className="flex min-w-0 flex-col gap-1">
              {step.title === undefined ? null : (
                <h3 lang={content.locale} className="text-title break-words">
                  {step.title}
                </h3>
              )}
              <StepSentence content={content} step={step} chosen={chosen} className="text-body" />
              <HeatLine step={step} />
              <StepNotes step={step} lang={content.locale} />
            </div>
          </div>
          {stepDurations(step).map((seconds, index) => (
            <TimerRing
              key={index}
              large
              value={timers.state(position, index, seconds)}
              onValueChange={(state) => {
                timers.change(position, index, state)
              }}
              onDone={timers.ring}
              labels={labels(seconds)}
              length={length(seconds)}
            />
          ))}
        </li>
      ))}
    </ol>
  )
}

const Guide = ({
  slot,
  name,
  recipe,
  content,
  saving,
  onEaten
}: Pick<FinishingProps, "slot" | "name" | "recipe" | "saving" | "onEaten"> & {
  readonly content: Option.Option<RecipeContent>
}) => {
  const { t, locale } = useI18n()
  const desktop = useLayout() === "desktop"
  // Without the Recipe's text the steps are still shown, as written, with nothing to scale them by.
  const read = Option.getOrElse(content, (): RecipeContent => ({
    title: "",
    locale,
    servings: slot.servings,
    ingredients: [],
    steps: []
  }))
  const scaled = scaleRecipe({ ...read, steps: slot.state.steps }, slot.servings)
  const needs = <Needs slot={slot} recipe={recipe} content={content} />
  const steps = <Steps slot={slot} name={name} content={scaled} steps={scaled.steps} />
  return (
    <>
      {desktop ? (
        <div className="grid flex-1 grid-cols-[20rem_minmax(0,1fr)] content-start gap-x-14 px-10 py-6 xl:grid-cols-[26rem_minmax(0,1fr)]">
          {needs}
          {steps}
        </div>
      ) : (
        <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-5 py-4">
          {needs}
          {steps}
        </div>
      )}
      <footer
        className={cx(
          "sticky bottom-0 flex border-t border-border bg-surface pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          desktop ? "justify-end px-10" : "px-5"
        )}
      >
        {slot.eaten ? (
          <p className="flex min-h-12 items-center gap-2 text-headline text-accent">
            <Icon icon={Check} size={22} />
            {t.plan.eaten}
          </p>
        ) : (
          <Button
            size="lg"
            icon={Check}
            disabled={saving}
            onClick={onEaten}
            className={cx("min-h-16", desktop ? "w-80" : "mx-auto w-full max-w-2xl")}
          >
            {t.plan.eaten}
          </Button>
        )}
      </footer>
    </>
  )
}

const Loading = () => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className="flex flex-col gap-3 px-5 py-4">
      <Skeleton className="h-24 w-full rounded-tall" />
      <Skeleton className="h-24 w-full rounded-tall" />
    </div>
  )
}

/** Reads the Recipe text the steps belong to, then shows the guide. */
const ForRecipe = ({
  recipe,
  ...props
}: Pick<FinishingProps, "slot" | "name" | "saving" | "onEaten"> & { readonly recipe: RecipeRecord }) => {
  const { t } = useI18n()
  const text = useStepsContent(recipe, props.slot.state.revisionId)
  switch (text._tag) {
    case "Loading":
      return <Loading />
    case "Failed":
      return (
        <div className="flex flex-col items-start gap-3 px-5 py-4">
          <p role="alert">{t.plan.loadFailed}</p>
          <Button variant="secondary" icon={RotateCcw} onClick={text.reload}>
            {t.tryAgain}
          </Button>
        </div>
      )
    case "Ready":
      return <Guide {...props} recipe={Option.some(recipe)} content={text.content} />
  }
}

/** The short guide that finishes a prepped meal: what to take out, what else is needed, the steps. */
export const Finishing = ({ slot, recipe, name, saving, onEaten, onClose }: FinishingProps) => {
  const { t } = useI18n()
  const desktop = useLayout() === "desktop"
  const titleId = useId()
  useWakeLock()
  const minutes = finishingMinutes(slot.state.steps)
  const props = { slot, name, saving, onEaten }
  return (
    <FullScreen titleId={titleId} onClose={onClose}>
      <div className="flex min-h-full flex-col">
        <header
          className={cx(
            "flex items-start gap-3 pt-[calc(env(safe-area-inset-top)+1rem)] pb-2",
            desktop ? "px-10" : "mx-auto w-full max-w-2xl px-5"
          )}
        >
          <IconButton size="lg" variant="filled" icon={ChevronLeft} label={t.plan.finishing.back} onClick={onClose} />
          <div className="min-w-0">
            <h1 id={titleId} className={cx("break-words", desktop ? "text-poster" : "text-display")}>
              {name}
            </h1>
            <p className="flex items-center gap-2 text-body text-text-muted">
              <StateMark state="Prepped" />
              {Option.match(minutes, {
                onNone: () => t.plan.states.Prepped,
                onSome: (value) => t.plan.finishing.readyIn(value)
              })}
            </p>
          </div>
        </header>
        {Option.match(recipe, {
          onNone: () => <Guide {...props} recipe={Option.none()} content={Option.none()} />,
          onSome: (value) => <ForRecipe {...props} recipe={value} />
        })}
      </div>
    </FullScreen>
  )
}
