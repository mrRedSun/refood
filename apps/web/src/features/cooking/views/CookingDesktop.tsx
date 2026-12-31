import { isDone, pause, Button, ChefHat, ChevronLeft, ChevronRight, cx, Info, start, X } from "@refood/ui"
import { Option } from "effect"
import { useEffect } from "react"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { stepTarget } from "../../recipes/model/linking.ts"
import { useLinking } from "../../recipes/parts/useLinking.ts"
import { cookingKey, type KeyPress } from "../model/keys.ts"
import { stepDurations, timerId, timerState } from "../model/session.ts"
import {
  ChefSheet,
  CurrentStep,
  HelpSheet,
  CookingIngredients,
  OtherTimers,
  ServingsControl,
  WakeLine
} from "./cookingParts.tsx"
import type { CookingControls } from "./useCooking.ts"

const focusOf = (target: EventTarget | null): KeyPress["focus"] => {
  if (!(target instanceof Element)) return "page"
  if (target.closest('[role="dialog"]') !== null) return "dialog"
  if (target.closest("input, textarea, select") !== null) return "field"
  return target.closest("button, a") !== null ? "control" : "page"
}

/** Arrows turn the steps and Space starts or pauses the step's timer, or goes on when it has none. */
const useCookingKeys = ({ session, current, go, change, now }: CookingControls) => {
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const action = cookingKey({
        key: event.key,
        modified: event.altKey || event.ctrlKey || event.metaKey || event.shiftKey,
        focus: focusOf(event.target)
      })
      if (action === "none") return
      event.preventDefault()
      if (action === "previous") go(session.step - 1)
      else if (action === "next") go(session.step + 1)
      else {
        const seconds = current === undefined ? undefined : stepDurations(current)[0]
        if (seconds === undefined) go(session.step + 1)
        else {
          const id = timerId(session.step, 0)
          const state = timerState(session, id, seconds)
          const time = now()
          if (isDone(state, time)) return
          change(session.step, id, state._tag === "Running" ? pause(state, time) : start(state, time))
        }
      }
    }
    window.addEventListener("keydown", press)
    return () => {
      window.removeEventListener("keydown", press)
    }
  }, [session, current, go, change, now])
}

/** The whole recipe at a glance: every step, the current one large, and what it takes beside it. */
export const CookingDesktop = ({ cooking }: { readonly cooking: CookingControls }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const { scaled, session, current, last, go, setSheet } = cooking
  useCookingKeys(cooking)
  // The ingredients of the step on screen are lit until another one is chosen.
  const linking = useLinking(Option.some(stepTarget(session.step)))
  return (
    <div className="flex h-dvh flex-col bg-bg">
      <Toolbar
        title={scaled.title}
        longTitle
        leading={
          <Button variant="secondary" icon={X} onClick={cooking.onExit}>
            {words.exit}
          </Button>
        }
      >
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            icon={Info}
            onClick={() => {
              setSheet("help")
            }}
          >
            {words.help}
          </Button>
          <Button
            variant="secondary"
            icon={ChefHat}
            onClick={() => {
              setSheet("chef")
            }}
          >
            {words.askChef}
          </Button>
        </div>
      </Toolbar>
      <p className="sr-only" role="status" aria-live="assertive">
        {cooking.announcement}
      </p>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={words.steps} className="w-64 shrink-0 overflow-y-auto border-r border-border p-3 2xl:w-96">
          <ol className="flex flex-col gap-1">
            {scaled.steps.map((step, index) => (
              <li key={index}>
                <button
                  type="button"
                  aria-current={index === session.step ? "step" : undefined}
                  className={cx(
                    "flex w-full cursor-pointer gap-3 rounded-lg px-3 py-2 text-left text-callout transition-colors",
                    index === session.step
                      ? "bg-accent-soft text-on-accent-soft"
                      : "text-text-muted hover:bg-surface-muted hover:text-text"
                  )}
                  onClick={() => {
                    go(index)
                  }}
                >
                  <span className="shrink-0 font-semibold tabular-nums">{index + 1}</span>
                  <span className="line-clamp-3 break-words">{step.title ?? step.text}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden p-6">
          <div className="m-auto flex w-full max-w-3xl flex-col gap-5">
            {current === undefined ? (
              <EmptyState icon={ChefHat} title={words.noSteps} hint="" />
            ) : (
              <CurrentStep
                cooking={cooking}
                linking={linking}
                step={current}
                className="min-h-80 justify-center p-8 2xl:p-10"
              />
            )}
            <div className="flex items-center justify-between gap-3">
              <Button
                variant="secondary"
                size="lg"
                icon={ChevronLeft}
                disabled={session.step === 0}
                onClick={() => {
                  go(session.step - 1)
                }}
              >
                {words.previous}
              </Button>
              <Button
                size="lg"
                icon={ChevronRight}
                onClick={() => {
                  if (last) cooking.onExit()
                  else go(session.step + 1)
                }}
              >
                {last ? words.finish : words.next}
              </Button>
            </div>
            <p className="text-center text-footnote text-text-muted">{words.keyHint}</p>
            <WakeLine cooking={cooking} className="text-center" />
          </div>
        </main>
        <aside className="relative flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-l border-border p-4 xl:w-80 2xl:w-96">
          <OtherTimers cooking={cooking} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-headline text-text">{words.ingredients}</h2>
            <ServingsControl cooking={cooking} />
          </div>
          <CookingIngredients cooking={cooking} linking={linking} />
        </aside>
      </div>
      <HelpSheet cooking={cooking} text={`${words.helpText} ${words.keyHint}`} />
      <ChefSheet cooking={cooking} />
    </div>
  )
}
