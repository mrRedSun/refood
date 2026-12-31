import { type RecipeStep, stepSentence } from "@refood/domain"
import {
  CookingStep,
  cx,
  formatClock,
  Icon,
  IconButton,
  remainingMs,
  Sheet,
  StepTimer,
  Stepper,
  Timer,
  useSpring,
  X
} from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion, type PanInfo } from "motion/react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { Extras } from "../../recipes/parts/Extras.tsx"
import { IngredientList } from "../../recipes/parts/IngredientList.tsx"
import { DoneWhen, HeatText, StepUses } from "../../recipes/parts/Method.tsx"
import type { LinkingControls } from "../../recipes/parts/useLinking.ts"
import { findDurations, splitDuration } from "../model/duration.ts"
import { stepDurations, timerId, timerState } from "../model/session.ts"
import { AskChefSheet } from "./AskChefSheet.tsx"
import type { CookingControls } from "./useCooking.ts"

/** How far a finger must travel, in CSS pixels, to turn to another step. */
const swipeDistance = 60

/** The step's text with each written duration as a button that starts its timer. */
const StepText = ({ step, onStart }: { readonly step: RecipeStep; readonly onStart: (index: number) => void }) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cooking
  const sentence = stepSentence(step, locale)
  const matches = findDurations(sentence)
  return (
    <>
      {matches.map((match, index) => {
        const { hours, minutes, seconds } = splitDuration(match.seconds)
        return (
          <span key={match.start}>
            {sentence.slice(matches[index - 1]?.end ?? 0, match.start)}
            <button
              type="button"
              aria-label={words.startTimer(words.duration(hours, minutes, seconds))}
              className="-mx-1 -my-1 inline min-h-11 cursor-pointer rounded-sm px-1 py-1 text-accent underline decoration-2 underline-offset-4"
              onClick={() => {
                onStart(index)
              }}
            >
              {sentence.slice(match.start, match.end)}
            </button>
          </span>
        )
      })}
      {sentence.slice(matches.at(-1)?.end ?? 0)}
    </>
  )
}

export const WakeLine = ({ cooking, className }: { readonly cooking: CookingControls; readonly className: string }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { wake } = cooking
  return (
    <p role="status" className={cx("text-footnote text-text-muted", className)}>
      {wake === "held"
        ? words.wakeOn
        : wake === "unsupported"
          ? words.wakeUnsupported
          : wake === "denied"
            ? words.wakeDenied
            : ""}
    </p>
  )
}

export const ServingsControl = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  return (
    <Stepper
      value={cooking.session.servings}
      min={1}
      max={100}
      valueLabel={t.kitchen.facts.servings(cooking.session.servings)}
      decreaseLabel={t.kitchen.recipe.fewer}
      increaseLabel={t.kitchen.recipe.more}
      onChange={cooking.scale}
    />
  )
}

export const OtherTimers = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { others, at, go, dismiss } = cooking
  return others.length === 0 ? null : (
    <ul className="flex flex-col gap-1">
      {others.map((timer) => (
        <li key={timer.id} className="flex items-center gap-2 rounded-lg bg-accent-soft pl-3 text-on-accent-soft">
          <Icon icon={Timer} size={16} />
          <button
            type="button"
            className="min-h-11 flex-1 cursor-pointer text-left text-callout tabular-nums"
            onClick={() => {
              go(timer.step)
            }}
          >
            {Option.match(timer.finishedAt, {
              onNone: () => words.running(timer.step + 1, formatClock(remainingMs(timer.state, at))),
              onSome: (time) => words.finished(timer.step + 1, new Date(time))
            })}
          </button>
          {Option.isSome(timer.finishedAt) ? (
            <IconButton
              icon={X}
              label={words.dismiss}
              onClick={() => {
                dismiss(timer.id)
              }}
            />
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** The step on screen with its timers. It slides in on a turn, and a swipe turns it. */
export const CurrentStep = ({
  cooking,
  linking,
  step,
  className
}: {
  readonly cooking: CookingControls
  readonly linking: LinkingControls
  readonly step: RecipeStep
  readonly className?: string
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { reduced, transition } = useSpring("gentle")
  const { session, scaled, go, change, now } = cooking
  const swipe = (_event: unknown, info: PanInfo) => {
    if (info.offset.x < -swipeDistance) go(session.step + 1)
    else if (info.offset.x > swipeDistance) go(session.step - 1)
  }
  const timerLabels = {
    start: words.timerStart,
    pause: words.timerPause,
    resume: words.timerResume,
    reset: words.timerReset,
    done: words.timerDone
  }
  return (
    // The leaving and the arriving step share one grid cell, so they cross over in place. motion's
    // "popLayout" would do it with an inline <style>, which the Content-Security-Policy blocks.
    <div className="grid grid-cols-1">
      <AnimatePresence initial={false}>
        <motion.div
          key={session.step}
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: 48 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, x: 0 }}
          exit={{ opacity: 0 }}
          transition={transition}
          onPanEnd={swipe}
          className="col-start-1 row-start-1 touch-pan-y"
        >
          <CookingStep
            large
            current
            {...(className === undefined ? {} : { className })}
            stepLabel={words.stepOf(session.step + 1, scaled.steps.length)}
            {...(step.title === undefined ? {} : { title: step.title })}
            text={<StepText step={step} onStart={cooking.startTimer} />}
          >
            {step.heat === undefined ? null : (
              <div>
                <HeatText heat={step.heat} />
              </div>
            )}
            <StepUses content={scaled} position={session.step} linking={linking} />
            {step.doneWhen === undefined ? null : <DoneWhen sign={step.doneWhen} lang={scaled.locale} />}
            {stepDurations(step).map((seconds, index) => {
              const id = timerId(session.step, index)
              return (
                <StepTimer
                  key={id}
                  durationMs={seconds * 1000}
                  labels={timerLabels}
                  now={now}
                  value={timerState(session, id, seconds)}
                  onValueChange={(state) => {
                    change(session.step, id, state)
                  }}
                />
              )
            })}
          </CookingStep>
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

/** The ingredients with their ticks, lit where the step on screen uses them. */
export const CookingIngredients = ({
  cooking,
  linking
}: {
  readonly cooking: CookingControls
  readonly linking: LinkingControls
}) => (
  <div className="@container flex flex-col gap-4">
    <IngredientList
      content={cooking.scaled}
      linking={linking}
      ticking={{ checked: cooking.session.checked, onCheck: cooking.check }}
    />
    <Extras content={cooking.scaled} />
  </div>
)

export const ChefSheet = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { recipe, session, locale, sheet, setSheet } = cooking
  return (
    <AskChefSheet
      open={sheet === "chef"}
      onClose={() => {
        setSheet("none")
      }}
      context={{
        recipeId: recipe.id,
        revisionId: recipe.revisionId,
        step: session.step,
        servings: session.servings,
        locale
      }}
    />
  )
}

export const HelpSheet = ({ cooking, text }: { readonly cooking: CookingControls; readonly text: string }) => {
  const { t } = useI18n()
  return (
    <Sheet
      open={cooking.sheet === "help"}
      onClose={() => {
        cooking.setSheet("none")
      }}
      title={t.kitchen.cooking.helpTitle}
      closeLabel={t.close}
    >
      <p className="pb-4 text-body text-text">{text}</p>
    </Sheet>
  )
}
