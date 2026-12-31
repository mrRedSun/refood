import { type Heat, type RecipeContent, type RecipeStep, stepSentence } from "@refood/domain"
import { cx, Icon, Info, start, StepTimer, Timer } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { splitDuration } from "../../cooking/model/duration.ts"
import { formatAmount } from "../model/amounts.ts"
import { ingredientTarget, stepIsLinked, stepsStateAmounts, stepTarget, type Target } from "../model/linking.ts"
import { IngredientDetails } from "./IngredientDetails.tsx"
import { useRecipeTimer } from "./timers.tsx"
import { stepId, type LinkingControls } from "./useLinking.ts"

const chip = "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-footnote dense:min-h-8"

const useDurationText = () => {
  const { t } = useI18n()
  return (seconds: number): string => {
    const { hours, minutes, seconds: rest } = splitDuration(seconds)
    return t.kitchen.cooking.duration(hours, minutes, rest)
  }
}

export const HeatText = ({ heat }: { readonly heat: Heat }) => {
  const { t } = useI18n()
  const words = t.kitchen.history
  return (
    <span className={cx(chip, "border border-border text-text")}>
      {heat._tag === "Hob" ? words.hob[heat.level] : words.oven(heat.celsius)}
    </span>
  )
}

/** What goes in at a step, each ingredient with how much of it. */
export const StepUses = ({
  content,
  position,
  linking
}: {
  readonly content: RecipeContent
  readonly position: number
  readonly linking: LinkingControls
}) => {
  const { t, locale } = useI18n()
  const uses = content.steps[position]?.uses ?? []
  if (uses.length === 0) return null
  const at = Option.some(position)
  const targets: readonly Target[] = uses.map((use) => ingredientTarget(use.ingredient, at))
  const opened = targets.find((target) => linking.isPinned(target))
  return (
    <div className="flex flex-col gap-2">
      <ul aria-label={t.kitchen.cards.goesIn} className="flex flex-wrap gap-1.5">
        {uses.map((use, order) => {
          const ingredient = content.ingredients[use.ingredient]
          const target = ingredientTarget(use.ingredient, at)
          if (ingredient === undefined) return null
          const chosen = Option.exists(
            linking.active,
            (active) => active._tag === "Ingredient" && active.index === use.ingredient
          )
          return (
            <li key={order}>
              <button
                type="button"
                aria-expanded={linking.isPinned(target)}
                {...linking.control(target, stepTarget(position))}
                className={cx(
                  chip,
                  "cursor-pointer text-left transition-colors",
                  chosen ? "bg-accent text-on-accent" : "bg-surface-muted text-text hover:bg-surface-pressed"
                )}
              >
                <span lang={content.locale}>{ingredient.name}</span>
                {use.amount === undefined ? null : (
                  <span className="font-semibold tabular-nums">{formatAmount(t, locale, use.amount)}</span>
                )}
              </button>
            </li>
          )
        })}
      </ul>
      {opened?._tag === "Ingredient" ? (
        <IngredientDetails
          id={`${linking.scope}-used-${String(position)}`}
          content={content}
          index={opened.index}
          scope={linking.scope}
          floating={false}
        />
      ) : null}
    </div>
  )
}

export const DoneWhen = ({ sign, lang }: { readonly sign: string; readonly lang: string }) => {
  const { t } = useI18n()
  return (
    <p className="flex items-start gap-2 text-callout text-text-muted group-data-linked:text-on-accent-soft">
      <Icon icon={Info} size={16} className="mt-1 shrink-0" />
      <span>
        <span className="font-semibold">{t.kitchen.cards.doneWhen}</span> <span lang={lang}>{sign}</span>
      </span>
    </p>
  )
}

/** A step's time, which starts its timer in place. */
const StepClock = ({ timerKey, seconds }: { readonly timerKey: string; readonly seconds: number }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const duration = useDurationText()
  const timer = useRecipeTimer(timerKey, seconds)
  return timer.state._tag === "Idle" ? (
    <button
      type="button"
      aria-label={words.startTimer(duration(seconds))}
      className={cx(chip, "cursor-pointer bg-surface-muted text-accent hover:bg-surface-pressed")}
      onClick={() => {
        timer.change(start(timer.state, Date.now()))
      }}
    >
      <Icon icon={Timer} size={16} />
      <span className="font-semibold">{duration(seconds)}</span>
    </button>
  ) : (
    <div className="w-full">
      <StepTimer
        durationMs={seconds * 1000}
        labels={{
          start: words.timerStart,
          pause: words.timerPause,
          resume: words.timerResume,
          reset: words.timerReset,
          done: words.timerDone
        }}
        value={timer.state}
        onValueChange={timer.change}
      />
    </div>
  )
}

const Step = ({
  content,
  step,
  position,
  linking,
  timerKey
}: {
  readonly content: RecipeContent
  readonly step: RecipeStep
  readonly position: number
  readonly linking: LinkingControls
  readonly timerKey: string
}) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cards
  const target = stepTarget(position)
  const linked = stepIsLinked(content, linking.active, position)
  return (
    // The pointer and a tap anywhere on the step choose it; the keyboard uses its heading's button.
    <li
      id={stepId(linking.scope, position)}
      data-linked={linked ? "" : undefined}
      onPointerEnter={linking.mouse(() => {
        linking.point(target)
      })}
      onPointerLeave={linking.mouse(linking.leave)}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button, a, [role=region]") === null) {
          linking.toggle(target)
        }
      }}
      className="group relative flex scroll-mt-20 gap-3 rounded-lg p-2 transition-colors data-linked:bg-accent-soft"
    >
      <span
        aria-hidden="true"
        className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-muted text-footnote font-semibold tabular-nums text-text group-data-linked:bg-accent group-data-linked:text-on-accent"
      >
        {position + 1}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <button
          type="button"
          aria-pressed={linking.isPinned(target)}
          {...linking.control(target)}
          className="-my-2 flex min-h-11 cursor-pointer items-center rounded-md text-left text-headline break-words text-text group-data-linked:text-on-accent-soft dense:-my-0.5 dense:min-h-8"
        >
          <span className="sr-only">{words.stepNumber(position + 1)}. </span>
          {step.title === undefined ? words.stepNumber(position + 1) : <span lang={content.locale}>{step.title}</span>}
        </button>
        {Option.isNone(step.timerSeconds) && step.heat === undefined ? null : (
          <div className="flex flex-wrap items-center gap-1.5">
            {Option.match(step.timerSeconds, {
              onNone: () => null,
              onSome: (seconds) => <StepClock timerKey={`${timerKey}:${String(position)}`} seconds={seconds} />
            })}
            {step.heat === undefined ? null : <HeatText heat={step.heat} />}
          </div>
        )}
        <StepUses content={content} position={position} linking={linking} />
        <p
          lang={content.locale}
          className="max-w-[68ch] text-body break-words text-text group-data-linked:text-on-accent-soft"
        >
          {stepSentence(step, locale)}
        </p>
        {step.doneWhen === undefined ? null : <DoneWhen sign={step.doneWhen} lang={content.locale} />}
      </div>
    </li>
  )
}

/** The method of a Recipe, step by step. `timerKey` names the Recipe its timers belong to. */
export const MethodList = ({
  content,
  linking,
  timerKey,
  writtenFor
}: {
  readonly content: RecipeContent
  readonly linking: LinkingControls
  readonly timerKey: string
  /** The servings the steps' own words were written for, when another number is on screen. */
  readonly writtenFor: Option.Option<number>
}) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2">
      {Option.isSome(writtenFor) && stepsStateAmounts(content) ? (
        <p className="px-2 text-footnote text-text-muted">
          {t.kitchen.cards.amountsInText(t.kitchen.facts.servings(writtenFor.value))}
        </p>
      ) : null}
      <ol className="flex flex-col gap-2">
        {content.steps.map((step, position) => (
          <Step
            key={position}
            content={content}
            step={step}
            position={position}
            linking={linking}
            timerKey={timerKey}
          />
        ))}
      </ol>
    </div>
  )
}
