import { AnimatePresence, motion } from "motion/react"
import { useEffect, useRef, useState } from "react"
import {
  Button,
  cx,
  idle,
  IconButton,
  TimerRing,
  TopBar,
  X,
  usePrefersReducedMotion,
  useSpring,
  type TimerState
} from "../../src/index.ts"
import { recipeById, type SampleRecipe } from "../data.ts"
import type { Dictionary, Locale } from "../i18n.ts"

export interface CookingViewProps {
  readonly t: Dictionary
  readonly locale: Locale
  readonly recipeId: string | undefined
  readonly onExit: () => void
}

/** The fullscreen CookingSession: every step on one page, the current one framed, timers inline. */
export const CookingView = ({ t, locale, recipeId, onExit }: CookingViewProps) => {
  const recipe = recipeId === undefined ? undefined : recipeById(recipeId)
  const { reduced, transition } = useSpring("sheet")
  return (
    <AnimatePresence>
      {recipe === undefined ? null : (
        <motion.div
          key={recipe.id}
          role="dialog"
          aria-modal="true"
          aria-label={recipe.title[locale]}
          className="fixed inset-0 z-40 overflow-y-auto bg-bg"
          initial={reduced ? { opacity: 0 } : { y: "100%" }}
          animate={reduced ? { opacity: 1 } : { y: 0 }}
          exit={reduced ? { opacity: 0 } : { y: "100%" }}
          transition={transition}
        >
          <Session t={t} locale={locale} recipe={recipe} onExit={onExit} />
        </motion.div>
      )}
    </AnimatePresence>
  )
}

const StepTimer = ({ t, minutes }: { readonly t: Dictionary; readonly minutes: number }) => {
  const [value, setValue] = useState<TimerState>(() => idle(minutes * 60_000))
  return <TimerRing value={value} onValueChange={setValue} labels={t.cooking.timer} length={`${String(minutes)}′`} />
}

const Session = ({
  t,
  locale,
  recipe,
  onExit
}: {
  readonly t: Dictionary
  readonly locale: Locale
  readonly recipe: SampleRecipe
  readonly onExit: () => void
}) => {
  const [current, setCurrent] = useState(0)
  const steps = useRef<(HTMLElement | null)[]>([])
  const exit = useRef<HTMLButtonElement>(null)
  const reduced = usePrefersReducedMotion()
  const last = recipe.steps.length - 1

  useEffect(() => {
    exit.current?.focus()
  }, [])

  const go = (index: number) => {
    setCurrent(index)
    steps.current[index]?.scrollIntoView({ block: "center", behavior: reduced ? "auto" : "smooth" })
  }

  return (
    <div
      className="mx-auto flex min-h-dvh max-w-lg flex-col"
      onKeyDown={(event) => {
        if (event.key === "Escape") onExit()
      }}
    >
      <TopBar
        title={recipe.title[locale]}
        leading={<IconButton ref={exit} icon={X} label={t.cooking.exit} onClick={onExit} />}
      />
      <ol className="flex flex-1 flex-col gap-3 px-4 pb-32 pt-2">
        {recipe.steps.map((step, index) => (
          <li
            key={step.text.en}
            ref={(element) => {
              steps.current[index] = element
            }}
          >
            <article aria-current={index === current ? "step" : undefined} className="flex flex-col gap-2 py-2">
              <p className="text-footnote font-medium text-text-muted">
                {t.cooking.step(index + 1, recipe.steps.length)}
              </p>
              <p className={cx("text-title font-normal", index === current ? "text-text" : "text-text-muted")}>
                {step.text[locale]}
              </p>
              {step.timerMinutes === undefined ? null : <StepTimer t={t} minutes={step.timerMinutes} />}
            </article>
          </li>
        ))}
      </ol>
      <div className="fixed inset-x-0 bottom-0 z-10 mx-auto flex max-w-lg gap-3 border-t border-border bg-bg px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <Button
          variant="secondary"
          size="lg"
          className="flex-1"
          disabled={current === 0}
          onClick={() => {
            go(current - 1)
          }}
        >
          {t.cooking.previous}
        </Button>
        <Button
          size="lg"
          className="flex-1"
          onClick={() => {
            if (current === last) onExit()
            else go(current + 1)
          }}
        >
          {current === last ? t.cooking.finish : t.cooking.next}
        </Button>
      </div>
    </div>
  )
}
