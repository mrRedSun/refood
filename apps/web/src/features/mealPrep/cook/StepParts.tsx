// One step of a MealPrep: what it is for, what goes in, and what to do.
import type { Heat, MealPrep, PrepStep, PrepUse } from "@refood/domain"
import { cx, Flame, Icon, TimerRing } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { formatAmount } from "../../recipes/model/amounts.ts"
import { heatText } from "../../recipes/model/heat.ts"
import { useStepLength, useTimerLabels } from "../../recipes/parts/Method.tsx"
import { wholeAmount } from "../model/uses.ts"
import { ChefNote, DishMark } from "../parts.tsx"
import type { Cook } from "./useCook.ts"

/** How far the cook stands: with the phone in reach, or at the stove with the screen on the counter. */
export type Distance = "near" | "counter" | "far"

type Dishes = MealPrep["content"]["dishes"]

export const StepDishes = ({ step, dishes }: { readonly step: PrepStep; readonly dishes: Dishes }) => (
  <p className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-body font-semibold text-text-muted">
    {step.dishes.map((dish) => {
      const name = dishes[dish]?.name ?? ""
      return (
        <span key={dish} className="inline-flex items-center gap-2">
          <DishMark dish={dish} name={name} size="sm" />
          {name}
        </span>
      )
    })}
  </p>
)

const amountSize = { near: "text-body", counter: "text-title", far: "text-title xl:text-section" } as const
const foodSize = {
  near: "text-body",
  counter: "text-title font-normal",
  far: "text-title font-normal xl:text-section xl:font-normal"
} as const

/** One food of a step: how much in all, and how it splits when several dishes share it. */
const FoodLine = ({
  use,
  step,
  dishes,
  distance
}: {
  readonly use: PrepUse
  readonly step: PrepStep
  readonly dishes: Dishes
  readonly distance: Distance
}) => {
  const { t, locale } = useI18n()
  const whole = wholeAmount(use)
  const [first, ...others] = use.dishes
  const small = distance === "near" ? "text-callout" : "text-body"
  const hint = [
    ...(use.note === undefined ? [] : [use.note]),
    ...(use.fromStep === undefined ? [] : [t.mealPrep.from(use.fromStep + 1)])
  ]
  return (
    <li className="col-span-2 grid grid-cols-subgrid items-baseline">
      <span className={cx("text-right font-bold whitespace-nowrap text-text tabular-nums", amountSize[distance])}>
        {Option.match(whole, { onNone: () => null, onSome: (amount) => formatAmount(t, locale, amount) })}
      </span>
      <span className={cx("flex min-w-0 flex-col text-text", foodSize[distance])}>
        <span>
          {/* Only one of the step's dishes takes it. */}
          {first !== undefined && others.length === 0 && step.dishes.length > 1 ? (
            <DishMark
              dish={first.dish}
              name={dishes[first.dish]?.name ?? ""}
              size="sm"
              className="mr-2 align-[-0.3em]"
            />
          ) : null}
          {use.food}
          {hint.length === 0 ? null : <span className={cx("text-text-muted", small)}>, {hint.join(", ")}</span>}
        </span>
        {others.length === 0 ? null : (
          <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {use.dishes.map(({ amount, dish }) => (
              <span key={dish} className={cx("inline-flex items-center gap-1.5", small)}>
                <DishMark dish={dish} name={dishes[dish]?.name ?? ""} size="sm" />
                {amount === undefined ? null : (
                  <b className="font-semibold whitespace-nowrap tabular-nums">{formatAmount(t, locale, amount)}</b>
                )}
                <span className="text-text-muted">{dishes[dish]?.name}</span>
              </span>
            ))}
          </span>
        )}
      </span>
    </li>
  )
}

export const Foods = ({
  step,
  dishes,
  distance
}: {
  readonly step: PrepStep
  readonly dishes: Dishes
  readonly distance: Distance
}) => {
  const uses = step.uses ?? []
  return uses.length === 0 ? null : (
    <ul
      className={cx(
        "grid grid-cols-[auto_minmax(0,1fr)] content-start",
        distance === "near" ? "gap-x-3 gap-y-2" : "gap-x-4 gap-y-3.5"
      )}
    >
      {uses.map((use, index) => (
        <FoodLine key={index} use={use} step={step} dishes={dishes} distance={distance} />
      ))}
    </ul>
  )
}

/** What a step needs, in one line. */
export const useFoodsLine = () => {
  const { t, locale } = useI18n()
  return (step: PrepStep): string =>
    (step.uses ?? [])
      .map((use) =>
        Option.match(wholeAmount(use), {
          onNone: () => use.food,
          onSome: (amount) => `${use.food} ${formatAmount(t, locale, amount)}`
        })
      )
      .join(", ")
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
