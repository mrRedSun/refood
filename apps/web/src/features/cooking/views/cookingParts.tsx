import type { RecipeStep } from "@refood/domain"
import {
  Button,
  cx,
  formatClock,
  Icon,
  IconButton,
  remainingMs,
  Sheet,
  TimerRing,
  Stepper,
  Timer,
  useSpring,
  X
} from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion, type PanInfo } from "motion/react"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { IngredientList } from "../../recipes/parts/IngredientList.tsx"
import {
  HeatLine,
  StepHeading,
  StepNotes,
  StepSentence,
  useStepLength,
  useTimerLabels
} from "../../recipes/parts/Method.tsx"
import { Notes } from "../../recipes/parts/Notes.tsx"
import type { Chosen } from "../../recipes/parts/useChosen.ts"
import { stepDurations, timerId, timerState } from "../model/session.ts"
import { askChef } from "../api/ChefApi.ts"
import { AskChefSheet } from "./AskChefSheet.tsx"
import type { CookingControls } from "./useCooking.ts"

/** How far a finger must travel, in CSS pixels, to turn to another step. */
const swipeDistance = 60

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
        <li key={timer.id} className="flex items-center gap-2 nest-control-1 bg-accent-soft pl-3 text-on-accent-soft">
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

const slide = {
  enter: (direction: number) => ({ opacity: 0, x: 48 * direction }),
  here: { opacity: 1, x: 0 },
  // Gone before the next one is solid, so the two never read as one.
  leave: (direction: number) => ({ opacity: 0, x: -48 * direction, transition: { duration: 0.08 } })
}
const fade = { enter: { opacity: 0 }, here: { opacity: 1 }, leave: { opacity: 0 } }

/** The step on screen with its timers. It slides in on a turn, and a swipe turns it. */
export const CurrentStep = ({
  cooking,
  chosen,
  step
}: {
  readonly cooking: CookingControls
  readonly chosen: Chosen
  readonly step: RecipeStep
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { reduced, transition } = useSpring("gentle")
  const { session, scaled, go, change, now } = cooking
  const labels = useTimerLabels()
  const length = useStepLength()
  const swipe = (_event: unknown, info: PanInfo) => {
    if (info.offset.x < -swipeDistance) go(session.step + 1)
    else if (info.offset.x > swipeDistance) go(session.step - 1)
  }
  const durations = stepDurations(step)
  // Which way the last turn went: the next step comes in from the right, the one before from the left.
  const [turn, setTurn] = useState({ step: session.step, direction: 1 })
  if (turn.step !== session.step) setTurn({ step: session.step, direction: Math.sign(session.step - turn.step) })
  return (
    // The leaving and the arriving step share one grid cell, so they cross over in place. motion's
    // "popLayout" would do it with an inline <style>, which the Content-Security-Policy blocks.
    <div className="grid grid-cols-1">
      <AnimatePresence initial={false} custom={turn.direction}>
        <motion.article
          key={session.step}
          aria-current="step"
          custom={turn.direction}
          variants={reduced ? fade : slide}
          initial="enter"
          animate="here"
          exit="leave"
          transition={reduced ? transition : { ...transition, opacity: { delay: 0.06, duration: 0.16 } }}
          onPanEnd={swipe}
          className="col-start-1 row-start-1 flex touch-pan-y flex-col gap-4"
        >
          <p className="text-footnote text-text-muted">{words.stepOf(session.step + 1, scaled.steps.length)}</p>
          <StepHeading content={scaled} step={step} position={session.step} className="text-section" />
          {durations.length === 0 ? null : (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              {durations.map((seconds, index) => {
                const id = timerId(session.step, index)
                return (
                  <TimerRing
                    key={id}
                    large
                    now={now}
                    labels={{ ...labels(seconds), start: words.timerStart }}
                    length={length(seconds)}
                    value={timerState(session, id, seconds)}
                    onValueChange={(state) => {
                      change(session.step, id, state)
                    }}
                  />
                )
              })}
            </div>
          )}
          <HeatLine step={step} />
          <StepSentence
            content={scaled}
            step={step}
            chosen={chosen}
            onDuration={cooking.startTimer}
            className="text-title font-normal"
          />
          <StepNotes step={step} lang={scaled.locale} />
        </motion.article>
      </AnimatePresence>
    </div>
  )
}

/** The ingredients with their ticks, at the servings being cooked. */
export const CookingIngredients = ({
  cooking,
  chosen
}: {
  readonly cooking: CookingControls
  readonly chosen: Chosen
}) => (
  <div className="flex flex-col gap-7">
    <IngredientList
      content={cooking.scaled}
      written={cooking.written}
      chosen={chosen}
      ticking={{ checked: cooking.session.checked, onCheck: cooking.check }}
    />
    <Notes content={cooking.scaled} written={cooking.written} photo={Option.none()} />
  </div>
)

export const ChefSheet = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const { recipe, session, locale, sheet, setSheet } = cooking
  const { servings, step } = session
  return (
    <AskChefSheet
      open={sheet === "chef"}
      onClose={() => {
        setSheet("none")
      }}
      intro={t.kitchen.chef.intro(step + 1)}
      ask={(question, onText) =>
        askChef({ recipeId: recipe.id, revisionId: recipe.revisionId, step, servings, locale, question }, onText)
      }
    />
  )
}

/** Ending is asked about, since it forgets the place and stops the timers. */
export const EndSheet = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const close = () => {
    cooking.setSheet("none")
  }
  return (
    <Sheet open={cooking.sheet === "end"} onClose={close} title={words.endTitle} closeLabel={t.close}>
      <div className="flex flex-col gap-3 pb-2">
        <p className="text-body text-text">{words.endText}</p>
        <div className="flex flex-col gap-2 dense:flex-row-reverse">
          <Button size="lg" onClick={cooking.end}>
            {words.end}
          </Button>
          <Button size="lg" variant="ghost" onClick={close}>
            {words.endKeep}
          </Button>
        </div>
      </div>
    </Sheet>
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
