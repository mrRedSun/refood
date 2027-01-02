import { isDone, pause, Button, ChefHat, ChevronDown, ChevronLeft, ChevronRight, cx, Info, start } from "@refood/ui"
import { stepWords } from "@refood/domain"
import { Option } from "effect"
import { useEffect } from "react"
import { EmptyState } from "../../../components/EmptyState.tsx"
import { Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { TimerPanel } from "../../timers/TimerView.tsx"
import { TimeLine } from "../../recipes/parts/TimeLine.tsx"
import { useChosen } from "../../recipes/parts/useChosen.ts"
import { cookingKey } from "../model/keys.ts"
import { stepDurations, timerId, timerState } from "../model/session.ts"
import {
  ChefSheet,
  CurrentStep,
  EndSheet,
  HelpSheet,
  CookingIngredients,
  OtherTimers,
  ServingsControl,
  WakeLine
} from "./cookingParts.tsx"
import { focusOf } from "./focusOf.ts"
import { UsedSheet } from "./UsedSheet.tsx"
import type { CookingControls } from "./useCooking.ts"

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
  const chosen = useChosen()
  return (
    <div className="canvas notice-motion flex h-dvh flex-col bg-surface pb-[var(--notice-room,0px)]">
      <Toolbar
        title={scaled.title}
        longTitle
        leading={
          <Button variant="secondary" icon={ChevronDown} onClick={cooking.fold}>
            {words.fold}
          </Button>
        }
      >
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" onClick={cooking.askToEnd}>
            {words.end}
          </Button>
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
      <div className="px-10 pt-4 empty:hidden">
        <TimeLine
          content={scaled}
          chosen={chosen.chosen}
          current={Option.some(session.step)}
          onStep={go}
          legend={false}
        />
      </div>
      <div className="flex min-h-0 flex-1">
        <nav aria-label={words.steps} className="w-64 shrink-0 overflow-y-auto py-6 pr-2 pl-7 2xl:w-96">
          <ol className="flex flex-col gap-1">
            {scaled.steps.map((step, index) => (
              <li key={index}>
                <button
                  type="button"
                  aria-current={index === session.step ? "step" : undefined}
                  className={cx(
                    "flex w-full cursor-pointer gap-3 py-2 pr-2 text-left text-callout transition-colors",
                    index === session.step ? "font-semibold text-text" : "text-text-muted hover:text-text"
                  )}
                  onClick={() => {
                    go(index)
                  }}
                >
                  <span className="min-w-4 shrink-0 font-semibold text-accent tabular-nums">{index + 1}</span>
                  <span className="line-clamp-3 break-words">{step.title ?? stepWords(step)}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <main className="flex min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto px-8 py-6">
          <div className="m-auto flex w-full max-w-3xl flex-col gap-5">
            {current === undefined ? (
              <EmptyState icon={ChefHat} title={words.noSteps} hint="" />
            ) : (
              <CurrentStep cooking={cooking} chosen={chosen} step={current} />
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
                  if (last) cooking.finish()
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
        <TimerPanel view={cooking.timers} className="w-92 shrink-0 px-6 py-5 xl:w-96">
          {(hidden) => (
            <aside
              className={cx(
                "relative w-72 shrink-0 flex-col gap-4 overflow-y-auto py-6 pr-8 pl-2 xl:w-80 2xl:w-96",
                hidden ? "hidden" : "flex"
              )}
            >
              <OtherTimers cooking={cooking} />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-section text-text">{words.ingredients}</h2>
                <ServingsControl cooking={cooking} />
              </div>
              <CookingIngredients cooking={cooking} chosen={chosen} />
            </aside>
          )}
        </TimerPanel>
      </div>
      <HelpSheet cooking={cooking} text={`${words.helpText} ${words.keyHint}`} />
      <ChefSheet cooking={cooking} />
      <UsedSheet cooking={cooking} />
      <EndSheet cooking={cooking} />
    </div>
  )
}
