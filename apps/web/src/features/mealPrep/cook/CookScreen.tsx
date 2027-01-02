// Cooking a MealPrep: one step on a stage, with the clocks and what they lead to. Each size of the
// screen has its own arrangement of the same parts.
import type { MealPrepId, MealPrepView, PrepStep } from "@refood/domain"
import { BookOpen, ChefHat, cx, Icon, LogOut, Timer, type IconGlyph } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useWakeLock } from "../../cooking/useWakeLock.ts"
import { useMinutesText } from "../../recipes/parts/Facts.tsx"
import { TimerPanel, TimerSheet } from "../../timers/TimerView.tsx"
import { mealPrepPath, storePrepPath } from "../paths.ts"
import { Loading, LoadFailed } from "../states.tsx"
import { useFollowed } from "../useFollowed.ts"
import { useShape } from "../useShape.ts"
import { Advance } from "./Advance.tsx"
import { ClockRow, ComingUp, Rail, RungNotice } from "./clocks.tsx"
import { CookSheets } from "./sheets.tsx"
import { Actions, Foods, StepDishes, StepSigns, useFoodsLine } from "./StepParts.tsx"
import { useCook, type Cook } from "./useCook.ts"

/** How far the cooking is: one mark a step. */
const Progress = ({ cook }: { readonly cook: Cook }) => (
  <div aria-hidden="true" className="flex w-full gap-1">
    {cook.content.steps.map((_, index) => (
      <span
        key={index}
        className={cx(
          "h-1.5 flex-1 rounded-tag",
          cook.isDone(index) ? "bg-accent" : index === cook.atHand ? "bg-text" : "bg-track"
        )}
      />
    ))}
  </div>
)

const Standing = ({ cook }: { readonly cook: Cook }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const minutes = useMinutesText()
  const wake = useWakeLock()
  const lock =
    wake === "unsupported"
      ? t.kitchen.cooking.wakeUnsupported
      : wake === "denied"
        ? t.kitchen.cooking.wakeDenied
        : undefined
  return (
    <div>
      <p className="flex flex-wrap gap-x-3 text-callout text-text-muted tabular-nums">
        <b className="font-semibold text-text">{words.stepOf(cook.index + 1, cook.content.steps.length)}</b>
        <span>{words.left(minutes(cook.ahead.minutesLeft))}</span>
      </p>
      <p role="status" className="text-footnote text-text-muted empty:hidden">
        {cook.unsaved ? words.unsaved : lock}
      </p>
    </div>
  )
}

const Tool = ({
  icon,
  text,
  label,
  onPress
}: {
  readonly icon: IconGlyph
  readonly text: string
  readonly label: string
  readonly onPress: () => void
}) => (
  <button
    type="button"
    aria-label={`${text}: ${label}`}
    title={label}
    onClick={onPress}
    className="flex h-14 min-w-16 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-tall bg-surface px-2 text-footnote font-semibold text-text shadow-raised transition-transform active:scale-[0.97]"
  >
    <Icon icon={icon} size={22} />
    {text}
  </button>
)

/** What is not on the screen all the time, one tap away and named. */
const Tools = ({ cook, onLeave }: { readonly cook: Cook; readonly onLeave: () => void }) => {
  const words = useI18n().t.mealPrep
  return (
    <div className="flex shrink-0 gap-2">
      <Tool icon={LogOut} text={words.tools.leave} label={words.leaveHint} onPress={onLeave} />
      <Tool
        icon={BookOpen}
        text={words.tools.steps}
        label={words.allSteps}
        onPress={() => {
          cook.setSheet({ _tag: "Steps" })
        }}
      />
      <Tool
        icon={ChefHat}
        text={words.tools.chef}
        label={words.askChef}
        onPress={() => {
          cook.setSheet({ _tag: "Chef" })
        }}
      />
    </div>
  )
}

/** What the step needs that is not ready yet. */
const Waiting = ({ cook, step }: { readonly cook: Cook; readonly step: PrepStep }) => {
  const words = useI18n().t.mealPrep
  const minutes = useMinutesText()
  return Option.match(cook.waiting(step), {
    onNone: () => null,
    onSome: ({ leftMs, timer }) => (
      <p className="flex items-center gap-3 text-headline text-text">
        <Icon icon={Timer} size={22} className="shrink-0 text-accent" />
        {words.waitsFor(timer.name, minutes(Math.max(1, Math.ceil(leftMs / 60_000))))}
      </p>
    )
  })
}

/** On a phone: what to take out for the next step, under the one at hand. */
const NextFoods = ({ cook }: { readonly cook: Cook }) => {
  const words = useI18n().t.mealPrep
  const foods = useFoodsLine()
  const next = cook.ahead.coming.find((entry) => entry._tag === "Step")
  const line = next === undefined ? "" : foods(cook.content.steps, next.index)
  return next === undefined || line === "" ? null : (
    <p className="border-t border-border pt-4 text-callout text-text-muted">
      <b className="block font-semibold text-text">{words.nextIs(next.step.title)}</b>
      {line}
    </p>
  )
}

interface StageProps {
  readonly cook: Cook
  readonly step: PrepStep
  readonly onLeave: () => void
}

const Wide = ({ cook, step, onLeave }: StageProps) => (
  <div className="canvas notice-motion flex h-dvh bg-surface pb-[var(--notice-room,0px)]">
    <main className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-center gap-3 px-8 pt-5 pb-5">
        <div className="flex min-w-0 flex-1 flex-col gap-2 pr-4">
          <Standing cook={cook} />
          <Progress cook={cook} />
        </div>
        <Tools cook={cook} onLeave={onLeave} />
      </header>
      <RungNotice cook={cook} distance="far" />
      <div key={cook.index} className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto px-8 pt-3 pb-10 xl:gap-9">
        <div className="flex flex-col gap-3">
          <StepDishes step={step} dishes={cook.dishes} />
          <h1 className="text-poster text-text">{step.title}</h1>
          <Waiting cook={cook} step={step} />
        </div>
        <div
          className={cx(
            "grid gap-x-12 gap-y-7",
            (step.uses ?? []).length > 0 && "grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
          )}
        >
          <Foods
            step={step}
            steps={cook.content.steps}
            stepIndex={cook.index}
            dishes={cook.dishes}
            distance="far"
            onLookStep={cook.look}
          />
          <div className="flex flex-col gap-8">
            <Actions cook={cook} step={step} distance="far" />
            <StepSigns step={step} />
          </div>
        </div>
      </div>
      <footer className="px-8 pt-2 pb-6">
        <Advance cook={cook} step={step} distance="far" />
      </footer>
    </main>
    <TimerPanel view={cook.timers} className="w-96 shrink-0 px-7 py-5 xl:w-112">
      {(hidden) => <Rail cook={cook} hidden={hidden} />}
    </TimerPanel>
  </div>
)

const Upright = ({ cook, step, onLeave }: StageProps) => (
  <div className="canvas notice-motion flex h-dvh flex-col bg-surface pb-[var(--notice-room,0px)]">
    <header className="flex flex-col gap-5 bg-surface-muted px-8 pt-[calc(env(safe-area-inset-top)+1.25rem)] pb-6">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Standing cook={cook} />
        </div>
        <Tools cook={cook} onLeave={onLeave} />
      </div>
      <Progress cook={cook} />
      <ClockRow cook={cook} distance="counter" />
    </header>
    <RungNotice cook={cook} distance="counter" />
    <main key={cook.index} className="flex min-h-0 flex-1 flex-col gap-8 overflow-y-auto px-8 pt-8 pb-12">
      <div className="flex flex-col gap-2">
        <StepDishes step={step} dishes={cook.dishes} />
        <h1 className="text-poster text-text">{step.title}</h1>
        <Waiting cook={cook} step={step} />
      </div>
      <Foods
        step={step}
        steps={cook.content.steps}
        stepIndex={cook.index}
        dishes={cook.dishes}
        distance="counter"
        onLookStep={cook.look}
      />
      <Actions cook={cook} step={step} distance="counter" />
      <StepSigns step={step} />
      <div className="mt-auto border-t border-border pt-6 empty:hidden">
        <ComingUp cook={cook} count={4} distance="counter" />
      </div>
    </main>
    <footer className="border-t border-border bg-surface px-8 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <Advance cook={cook} step={step} distance="counter" />
    </footer>
    <TimerSheet view={cook.timers} />
  </div>
)

const Phone = ({ cook, step, onLeave }: StageProps) => (
  <div className="canvas notice-motion flex h-dvh flex-col bg-surface pb-[var(--notice-room,0px)]">
    <header className="flex flex-col gap-3 bg-surface-muted px-5 pt-[calc(env(safe-area-inset-top)+0.75rem)] pb-3.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <Standing cook={cook} />
        </div>
        <Tools cook={cook} onLeave={onLeave} />
      </div>
      <ClockRow cook={cook} distance="near" />
    </header>
    <RungNotice cook={cook} distance="near" />
    <main key={cook.index} className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-5 pt-5 pb-10">
      <div className="flex flex-col gap-2">
        <StepDishes step={step} dishes={cook.dishes} />
        <h1 className="text-display text-text">{step.title}</h1>
        <Waiting cook={cook} step={step} />
      </div>
      <Foods
        step={step}
        steps={cook.content.steps}
        stepIndex={cook.index}
        dishes={cook.dishes}
        distance="near"
        onLookStep={cook.look}
      />
      <Actions cook={cook} step={step} distance="near" />
      <StepSigns step={step} />
      <NextFoods cook={cook} />
    </main>
    <footer className="border-t border-border bg-surface px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <Advance cook={cook} step={step} distance="near" />
    </footer>
    <TimerSheet view={cook.timers} />
  </div>
)

const stages = { wide: Wide, upright: Upright, phone: Phone } as const

const Stage = ({
  view,
  onLeave,
  onStore
}: {
  readonly view: MealPrepView
  readonly onLeave: () => void
  readonly onStore: () => void
}) => {
  const { t } = useI18n()
  const cook = useCook(view, onStore)
  const Arrangement = stages[useShape()]
  const step = cook.content.steps[cook.index]
  return step === undefined ? null : (
    <>
      <p role="status" className="sr-only">
        {t.mealPrep.stepOf(cook.index + 1, cook.content.steps.length)}. {step.title}
      </p>
      <Arrangement cook={cook} step={step} onLeave={onLeave} />
      <CookSheets cook={cook} onStore={onStore} />
    </>
  )
}

export const CookScreen = ({ id }: { readonly id: MealPrepId }) => {
  const navigate = useNavigate()
  const toPage = () => {
    void navigate({ to: mealPrepPath, params: { mealPrepId: id }, replace: true })
  }
  const followed = useFollowed(id, toPage)
  switch (followed._tag) {
    case "Opening":
      return <Loading />
    case "Failed":
      return <LoadFailed error={followed.error} onRetry={toPage} />
    case "Ready":
      return (
        <Stage
          view={followed.view}
          onLeave={() => {
            void navigate({ to: "/plan" })
          }}
          onStore={() => {
            void navigate({ to: storePrepPath, params: { mealPrepId: id } })
          }}
        />
      )
  }
}
