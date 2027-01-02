// One step of a MealPrep: what it is for, what goes in, and what to do.
import type { Amount, Heat, Locale, MealPrep, PrepStep, PrepUse } from "@refood/domain"
import { cx, Flame, Icon, TimerRing } from "@refood/ui"
import { Fragment } from "react"
import type { Dictionary } from "../../../i18n/dictionary.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatAmount } from "../../recipes/model/amounts.ts"
import { heatText } from "../../recipes/model/heat.ts"
import { useStepLength, useTimerLabels } from "../../recipes/parts/Method.tsx"
import { resolveUse, type ResolvedDishAmount, type ResolvedTotal } from "../model/uses.ts"
import { ChefNote } from "../parts.tsx"
import type { Cook } from "./useCook.ts"

/** How far the cook stands: with the phone in reach, or at the stove with the screen on the counter. */
export type Distance = "near" | "counter" | "far"

type Dishes = MealPrep["content"]["dishes"]

export const StepDishes = ({ step, dishes }: { readonly step: PrepStep; readonly dishes: Dishes }) => {
  const names = step.dishes.map((dish) => dishes[dish]?.name ?? "").filter((name) => name !== "")
  return names.length === 0 ? null : <p className="text-body font-semibold text-text-muted">{names.join(" · ")}</p>
}

const primarySize = {
  near: "text-body",
  counter: "text-title",
  far: "text-title xl:text-section"
} as const

const listWidth = {
  near: "max-w-lg",
  counter: "max-w-xl",
  far: "max-w-xl xl:max-w-2xl"
} as const

const formatAmounts = (t: Dictionary, locale: Locale, amounts: readonly Amount[]): string =>
  amounts.map((amount) => formatAmount(t, locale, amount)).join(" + ")

export const formatResolvedTotal = (t: Dictionary, locale: Locale, total: ResolvedTotal): string => {
  switch (total._tag) {
    case "Amounts": {
      const joined = formatAmounts(t, locale, total.amounts)
      return total.plusToTaste ? `${joined} + ${t.kitchen.recipe.toTaste}` : joined
    }
    case "InAll":
      return t.mealPrep.inAll(formatAmounts(t, locale, total.amounts))
    case "ToTaste":
      return t.kitchen.recipe.toTaste
    case "AllOfIt":
      return t.mealPrep.allOfIt
  }
}

const formatDishAmount = (t: Dictionary, locale: Locale, amount: ResolvedDishAmount): string => {
  switch (amount._tag) {
    case "Amount":
      return formatAmount(t, locale, amount.amount)
    case "ToTaste":
      return t.kitchen.recipe.toTaste
    case "ItsShare":
      return t.mealPrep.itsShare
    case "AllOfIt":
      return t.mealPrep.allOfIt
  }
}

/** One food of a step: name on the left, total always on the right, and each dish's share lined up under it. */
const FoodLine = ({
  use,
  step,
  steps,
  stepIndex,
  dishes,
  distance,
  onLookStep
}: {
  readonly use: PrepUse
  readonly step: PrepStep
  readonly steps: readonly PrepStep[]
  readonly stepIndex: number
  readonly dishes: Dishes
  readonly distance: Distance
  readonly onLookStep?: ((step: number) => void) | undefined
}) => {
  const { t, locale } = useI18n()
  const resolved = resolveUse(steps, stepIndex, use)
  const small = distance === "near" ? "text-callout" : "text-body"
  const totalText = formatResolvedTotal(t, locale, resolved.total)
  const [first, ...others] = resolved.dishes
  const showSubLines = step.dishes.length > 1
  const { fromStep } = use
  return (
    <li
      className={cx(
        "col-span-2 grid grid-cols-subgrid items-baseline border-b border-border first:pt-0 last:border-b-0 last:pb-0",
        distance === "near" ? "py-2.5" : "py-3.5"
      )}
    >
      <span className={cx("min-w-0 font-semibold text-text", primarySize[distance])}>
        <span>{use.food}</span>
        {use.note === undefined ? null : <span className={cx("font-normal text-text-muted", small)}>, {use.note}</span>}
        {fromStep === undefined ? null : (
          <span className={cx("font-normal text-text-muted", small)}>
            {" · "}
            {onLookStep === undefined ? (
              <span>{t.mealPrep.from(fromStep + 1)}</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onLookStep(fromStep)
                }}
                className="inline cursor-pointer rounded-tag px-0.5 py-0.5 text-left underline decoration-border-strong underline-offset-4 transition-colors hover:text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                {t.mealPrep.from(fromStep + 1)}
              </button>
            )}
          </span>
        )}
      </span>
      <span className={cx("text-right font-bold whitespace-nowrap text-text tabular-nums", primarySize[distance])}>
        {totalText}
      </span>
      {showSubLines && first !== undefined && others.length === 0 ? (
        <span className={cx("col-span-2 mt-1 text-text-muted", small)}>
          {t.mealPrep.allFor(dishes[first.dish]?.name ?? "")}
        </span>
      ) : null}
      {showSubLines && others.length > 0
        ? resolved.dishes.map((entry, idx) => (
            <Fragment key={entry.dish}>
              <span className={cx("min-w-0 text-text-muted", idx === 0 ? "mt-1" : "mt-0.5", small)}>
                {dishes[entry.dish]?.name}
              </span>
              <span
                className={cx(
                  "text-right whitespace-nowrap text-text-muted tabular-nums",
                  idx === 0 ? "mt-1" : "mt-0.5",
                  small
                )}
              >
                {formatDishAmount(t, locale, entry.amount)}
              </span>
            </Fragment>
          ))
        : null}
    </li>
  )
}

export const Foods = ({
  step,
  steps,
  stepIndex,
  dishes,
  distance,
  onLookStep
}: {
  readonly step: PrepStep
  readonly steps: readonly PrepStep[]
  readonly stepIndex: number
  readonly dishes: Dishes
  readonly distance: Distance
  readonly onLookStep?: ((step: number) => void) | undefined
}) => {
  const uses = step.uses ?? []
  return uses.length === 0 ? null : (
    <ul
      className={cx(
        "grid w-full grid-cols-[minmax(0,1fr)_auto] content-start",
        listWidth[distance],
        distance === "near" ? "gap-x-3" : "gap-x-5"
      )}
    >
      {uses.map((use, index) => (
        <FoodLine
          key={index}
          use={use}
          step={step}
          steps={steps}
          stepIndex={stepIndex}
          dishes={dishes}
          distance={distance}
          onLookStep={onLookStep}
        />
      ))}
    </ul>
  )
}

/** What a step needs, in one line, in the same food-then-amount order. */
export const useFoodsLine = () => {
  const { t, locale } = useI18n()
  return (steps: readonly PrepStep[], stepIndex: number): string => {
    const step = steps[stepIndex]
    if (step === undefined) return ""
    return (step.uses ?? [])
      .map((use) => `${use.food} ${formatResolvedTotal(t, locale, resolveUse(steps, stepIndex, use).total)}`)
      .join(", ")
  }
}

const actionsSize = {
  near: "gap-3 text-title font-medium",
  counter: "gap-5 text-section font-medium",
  far: "gap-5 text-section font-medium xl:gap-7 xl:text-display xl:font-medium"
} as const

const ActionTimer = ({
  cook,
  action,
  seconds
}: {
  readonly cook: Cook
  readonly action: number
  readonly seconds: number
}) => {
  const labels = useTimerLabels()
  const length = useStepLength()
  const { change, value } = cook.actionTimer(action, seconds)
  return <TimerRing large value={value} onValueChange={change} length={length(seconds)} labels={labels(seconds)} />
}

export const Actions = ({
  cook,
  step,
  distance
}: {
  readonly cook: Cook
  readonly step: PrepStep
  readonly distance: Distance
}) => (
  <ol className={cx("flex flex-col text-text", actionsSize[distance])}>
    {step.actions.map(({ text, timerSeconds }, index) => (
      <li key={index} className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <span className="min-w-0 flex-[1_1_12rem] break-words">{text}</span>
        {timerSeconds === undefined ? null : <ActionTimer cook={cook} action={index} seconds={timerSeconds} />}
      </li>
    ))}
  </ol>
)

const useHeat = () => {
  const { t } = useI18n()
  const words = t.kitchen.history
  return (heat: Heat): string => heatText(words, heat)
}

/** The heat, the sign that it is ready, and the chef's note. */
export const StepSigns = ({ step }: { readonly step: PrepStep }) => {
  const { t } = useI18n()
  const heatText = useHeat()
  return step.heat === undefined && step.doneWhen === undefined && step.note === undefined ? null : (
    <div className="flex flex-col gap-3">
      {step.heat === undefined ? null : (
        <p className="flex items-start gap-3 text-body font-semibold text-text">
          <Icon icon={Flame} size={22} className="mt-0.5 shrink-0 text-accent" />
          <span className="first-letter:uppercase">{heatText(step.heat)}</span>
        </p>
      )}
      {step.doneWhen === undefined ? null : <p className="text-body text-text">{t.mealPrep.doneWhen(step.doneWhen)}</p>}
      {step.note === undefined ? null : <ChefNote>{step.note}</ChefNote>}
    </div>
  )
}
