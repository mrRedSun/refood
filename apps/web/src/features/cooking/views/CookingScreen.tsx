import { scaleRecipe, Servings, type Locale, type RecipeContent, type RecipeId, type RecipeStep } from "@refood/domain"
import {
  Button,
  CheckRow,
  ChefHat,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  CookingStep,
  formatClock,
  Icon,
  IconButton,
  Info,
  remainingMs,
  Sheet,
  ShoppingBasket,
  start,
  StepTimer,
  Stepper,
  Timer,
  useSpring,
  X,
  type TimerState
} from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion, type PanInfo } from "motion/react"
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { recipeCalls, type RecipeRecord } from "../../recipes/api/RecipeApi.ts"
import { amountText, confidenceText } from "../../recipes/model/amounts.ts"
import { useTranslation } from "../../recipes/useTranslation.ts"
import { failureText } from "../../recipes/views/shared.tsx"
import { createChime, type Chime } from "../chime.ts"
import { findDurations, splitDuration } from "../model/duration.ts"
import { newlyDone, sessionReducer, startSession, stepDurations, timerId, timerState } from "../model/session.ts"
import { useWakeLock } from "../useWakeLock.ts"
import { AskChefSheet } from "./AskChefSheet.tsx"

export interface CookingScreenProps {
  readonly id: RecipeId
  readonly servings: Option.Option<Servings>
  readonly language: Locale
  readonly onExit: () => void
  /** The clock; tests pass a fake one. */
  readonly now?: () => number
  readonly chime?: () => Chime
}

const systemNow = (): number => Date.now()

/** How far a finger must travel, in CSS pixels, to turn to another step. */
const swipeDistance = 60

/** The step's text with each written duration as a button that starts its timer. */
const StepText = ({ step, onStart }: { readonly step: RecipeStep; readonly onStart: (index: number) => void }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const matches = findDurations(step.text)
  return (
    <>
      {matches.map((match, index) => {
        const { hours, minutes, seconds } = splitDuration(match.seconds)
        return (
          <span key={match.start}>
            {step.text.slice(matches[index - 1]?.end ?? 0, match.start)}
            <button
              type="button"
              aria-label={words.startTimer(words.duration(hours, minutes, seconds))}
              className="-my-1 inline min-h-11 rounded-sm px-1 py-1 text-accent underline decoration-2 underline-offset-4"
              onClick={() => {
                onStart(index)
              }}
            >
              {step.text.slice(match.start, match.end)}
            </button>
          </span>
        )
      })}
      {step.text.slice(matches.at(-1)?.end ?? 0)}
    </>
  )
}

const Cooking = ({
  recipe,
  content,
  initialServings,
  onExit,
  now,
  chime
}: {
  readonly recipe: RecipeRecord
  /** The text on screen, in the language being cooked in, at the Recipe's own servings. */
  readonly content: RecipeContent
  readonly initialServings: Servings
  readonly onExit: () => void
  readonly now: () => number
  readonly chime: () => Chime
}) => {
  const { t, locale } = useI18n()
  const words = t.kitchen.cooking
  const wake = useWakeLock()
  const { reduced, transition } = useSpring("gentle")
  const [session, dispatch] = useReducer(sessionReducer, startSession(content.steps.length, initialServings))
  const [at, setAt] = useState(() => now())
  const [sheet, setSheet] = useState<"none" | "ingredients" | "chef" | "help">("none")
  const [bell] = useState(chime)
  const [announcement, setAnnouncement] = useState("")
  const scaled = useMemo(() => scaleRecipe(content, session.servings), [content, session.servings])
  const running = Object.values(session.timers).some(
    (timer) => timer.state._tag === "Running" && Option.isNone(timer.finishedAt)
  )
  const sessionRef = useRef(session)
  useEffect(() => {
    sessionRef.current = session
  }, [session])

  useEffect(
    () => () => {
      bell.close()
    },
    [bell]
  )

  // One clock for every timer, so one on another step still rings.
  useEffect(() => {
    if (!running) return
    const tick = () => {
      const time = now()
      setAt(time)
      const done = newlyDone(sessionRef.current, time)
      if (done.length === 0) return
      // The ref moves on at once, so the next tick cannot ring the same timer again.
      sessionRef.current = sessionReducer(sessionRef.current, { _tag: "Ticked", now: time })
      dispatch({ _tag: "Ticked", now: time })
      bell.ring()
      // The step on screen announces its own timer; this speaks for the others.
      const elsewhere = done.filter((timer) => timer.step !== sessionRef.current.step)
      setAnnouncement(elsewhere.map((timer) => words.finished(timer.step + 1, new Date(time))).join(". "))
    }
    document.addEventListener("visibilitychange", tick)
    const interval = window.setInterval(tick, 250)
    return () => {
      document.removeEventListener("visibilitychange", tick)
      window.clearInterval(interval)
    }
  }, [running, now, bell, words])

  const change = useCallback(
    (step: number, id: string, state: TimerState) => {
      bell.prime()
      setAt(now())
      dispatch({ _tag: "TimerChanged", id, step, state })
    },
    [bell, now]
  )

  const go = (step: number) => {
    dispatch({ _tag: "WentTo", step })
  }

  const swipe = (_event: unknown, info: PanInfo) => {
    if (info.offset.x < -swipeDistance) go(session.step + 1)
    else if (info.offset.x > swipeDistance) go(session.step - 1)
  }

  const current = scaled.steps[session.step]
  const last = session.step >= scaled.steps.length - 1
  const timerLabels = {
    start: words.timerStart,
    pause: words.timerPause,
    resume: words.timerResume,
    reset: words.timerReset,
    done: words.timerDone
  }
  const others = Object.values(session.timers).filter(
    (timer) => timer.state._tag === "Running" && (timer.step !== session.step || Option.isSome(timer.finishedAt))
  )

  return (
    <div className="mx-auto flex h-dvh max-w-lg flex-col bg-bg pt-[env(safe-area-inset-top)] lg:max-w-5xl">
      <header className="flex items-center gap-1 px-2 py-1">
        <IconButton icon={X} label={words.exit} onClick={onExit} />
        <h1 className="flex-1 truncate text-center text-headline text-text">{scaled.title}</h1>
        <IconButton
          icon={Info}
          label={words.help}
          onClick={() => {
            setSheet("help")
          }}
        />
      </header>
      <p role="status" className="px-4 pb-2 text-center text-footnote text-text-muted">
        {wake === "held"
          ? words.wakeOn
          : wake === "unsupported"
            ? words.wakeUnsupported
            : wake === "denied"
              ? words.wakeDenied
              : ""}
      </p>
      <p className="sr-only" role="status" aria-live="assertive">
        {announcement}
      </p>

      <div className="flex justify-center pb-2">
        <Stepper
          value={session.servings}
          min={1}
          max={100}
          valueLabel={t.kitchen.facts.servings(session.servings)}
          decreaseLabel={t.kitchen.recipe.fewer}
          increaseLabel={t.kitchen.recipe.more}
          onChange={(value) => {
            dispatch({ _tag: "Scaled", servings: Servings.make(value) })
          }}
        />
      </div>

      {others.length === 0 ? null : (
        <ul className="flex flex-col gap-1 px-4 pb-2">
          {others.map((timer) => (
            <li key={timer.id} className="flex items-center gap-2 rounded-lg bg-accent-soft pl-3 text-on-accent-soft">
              <Icon icon={Timer} size={16} />
              <button
                type="button"
                className="min-h-11 flex-1 text-left text-callout tabular-nums"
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
                    dispatch({ _tag: "Dismissed", id: timer.id })
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-4 pb-4">
        {current === undefined ? (
          <EmptyState icon={ChefHat} title={words.noSteps} hint="" />
        ) : (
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
                  stepLabel={words.stepOf(session.step + 1, scaled.steps.length)}
                  text={
                    <StepText
                      step={current}
                      onStart={(index) => {
                        const seconds = stepDurations(current)[index] ?? 0
                        const id = timerId(session.step, index)
                        const state = timerState(session, id, seconds)
                        // A timer that is running, or has rung, is left alone.
                        if (state._tag !== "Running") change(session.step, id, start(state, now()))
                      }}
                    />
                  }
                >
                  {stepDurations(current).map((seconds, index) => {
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
        )}
      </main>

      <footer className="flex flex-col gap-2 border-t border-border px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="ghost"
            icon={ShoppingBasket}
            onClick={() => {
              setSheet("ingredients")
            }}
          >
            {words.ingredients}
          </Button>
          <Button
            variant="ghost"
            icon={ChefHat}
            onClick={() => {
              setSheet("chef")
            }}
          >
            {words.askChef}
          </Button>
        </div>
        <div className="flex gap-2">
          <IconButton
            icon={ChevronLeft}
            label={words.previous}
            variant="filled"
            className="size-13"
            disabled={session.step === 0}
            onClick={() => {
              go(session.step - 1)
            }}
          />
          <Button
            size="lg"
            className="flex-1"
            icon={ChevronRight}
            onClick={() => {
              if (last) onExit()
              else go(session.step + 1)
            }}
          >
            {last ? words.finish : words.next}
          </Button>
        </div>
      </footer>

      <Sheet
        open={sheet === "ingredients"}
        onClose={() => {
          setSheet("none")
        }}
        title={words.ingredients}
        closeLabel={t.close}
      >
        {scaled.ingredients.map((ingredient, index) => (
          <CheckRow
            key={`${ingredient.name}-${String(index)}`}
            title={ingredient.name}
            description={[
              amountText(t, locale, ingredient),
              ...Option.match(ingredient.confidence, {
                onNone: () => [],
                onSome: (confidence) => [confidenceText(t, confidence).label]
              })
            ].join(" · ")}
            checked={session.checked.has(index)}
            onChange={(on) => {
              dispatch({ _tag: "Checked", ingredient: index, on })
            }}
          />
        ))}
      </Sheet>
      <Sheet
        open={sheet === "help"}
        onClose={() => {
          setSheet("none")
        }}
        title={words.helpTitle}
        closeLabel={t.close}
      >
        <p className="pb-4 text-body text-text">{words.helpText}</p>
      </Sheet>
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
    </div>
  )
}

const Loaded = ({
  recipe,
  language,
  servings,
  ...rest
}: {
  readonly recipe: RecipeRecord
  readonly language: Locale
  readonly servings: Option.Option<Servings>
  readonly onExit: () => void
  readonly now: () => number
  readonly chime: () => Chime
}) => {
  const translation = useTranslation(recipe, language)
  return (
    <Cooking
      {...rest}
      recipe={recipe}
      content={translation._tag === "Translated" ? translation.content : recipe.content}
      initialServings={Option.getOrElse(servings, () => recipe.content.servings)}
    />
  )
}

/** Guided Cooking Mode: the whole screen, one step at a time, with the screen kept on. */
export const CookingScreen = ({ id, now = systemNow, chime = createChime, ...props }: CookingScreenProps) => {
  const { t } = useI18n()
  const query = useMemo(() => recipeCalls.get(id), [id])
  const { state, reload } = useRemote(query)
  switch (state._tag) {
    case "Loading":
      return (
        <div role="status" className="flex h-dvh items-center justify-center text-text-muted">
          {t.loading}
        </div>
      )
    case "Failed":
      return (
        <EmptyState
          icon={CloudOff}
          title={t.kitchen.library.failedTitle}
          hint={failureText(t, state.error)}
          action={
            <div className="flex flex-col gap-2">
              <Button variant="secondary" onClick={reload}>
                {t.tryAgain}
              </Button>
              <Button variant="ghost" onClick={props.onExit}>
                {t.kitchen.cooking.exit}
              </Button>
            </div>
          }
        />
      )
    case "Ready":
      return <Loaded {...props} recipe={state.value} now={now} chime={chime} />
  }
}
