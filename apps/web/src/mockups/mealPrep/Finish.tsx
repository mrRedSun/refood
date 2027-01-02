import { Button, Check, ChevronLeft, cx, Icon, IconButton, Refrigerator, TimerRing, type TimerState } from "@refood/ui"
import { useState } from "react"
import { BigAction, DishMark, StateMark } from "./parts.tsx"
import { finishing, type FinishStep } from "./sample.ts"
import { useShape, type Go } from "./view.ts"
import { useWords } from "./words.ts"

const StepTimer = ({ minutes }: { readonly minutes: number }) => {
  const { w } = useWords()
  const [timer, setTimer] = useState<TimerState>({ _tag: "Idle", durationMs: minutes * 60_000 })
  return (
    <TimerRing
      large
      value={timer}
      onValueChange={setTimer}
      length={w.minutes(minutes)}
      labels={{
        start: w.startTimer(minutes),
        pause: w.timerPause,
        resume: w.timerResume,
        reset: w.back,
        done: w.rung
      }}
    />
  )
}

/** The last minutes of a Prepped meal: short enough to be seen whole, so there is nothing to page through. */
export const Finish = ({ go }: { readonly go: Go }) => {
  const { w, tx } = useWords()
  const shape = useShape()
  const narrow = shape === "phone"
  const all: readonly FinishStep[] = finishing.steps
  const gutter = narrow ? "px-5" : "px-8"
  const toPlan = () => {
    go.to("plan")
  }
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className={cx("flex items-start gap-4 pt-5 pb-6", gutter)}>
        <IconButton size="lg" variant="filled" icon={ChevronLeft} label={w.plan} onClick={toPlan} />
        <div className="min-w-0 flex-1">
          <h1 className={narrow ? "text-display text-text" : "text-poster text-text"}>{tx(finishing.dish.name)}</h1>
          <p className="mt-1 flex items-center gap-2 text-body text-text-muted">
            <StateMark state="prepped" />
            {w.readyIn(finishing.minutes)}
          </p>
        </div>
        {narrow ? null : <DishMark dish="schnitzel" size="lg" />}
      </header>
      <main
        className={cx(
          "grid flex-1 content-start gap-y-8 pb-8",
          gutter,
          shape === "wide" ? "grid-cols-[20rem_minmax(0,1fr)] gap-x-14 xl:grid-cols-[26rem_minmax(0,1fr)]" : ""
        )}
      >
        <section className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <h2 className="flex items-center gap-2.5 text-headline text-text">
              <Icon icon={Refrigerator} size={22} className="text-accent" />
              {w.fromFridge}
            </h2>
            {finishing.ready.map((food, index) => (
              <div key={index}>
                <p className="text-title text-text">
                  {tx(food.amount)} {tx(food.name)}
                </p>
                <p className="text-body text-text-muted">{tx(food.where)}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            <h2 className="text-headline text-text">{w.alsoNeed}</h2>
            <ul
              className={cx(
                "text-step font-normal text-text",
                shape === "wide" ? "flex flex-col gap-1" : "flex flex-wrap gap-x-6 gap-y-1"
              )}
            >
              {finishing.also.map((food, index) => (
                <li key={index}>
                  <b className="font-semibold">{tx(food.amount)}</b> {tx(food.name)}
                </li>
              ))}
            </ul>
          </div>
          <p className="flex gap-2.5 text-body text-text-muted">
            <Icon icon={Check} size={22} className="shrink-0 text-accent" />
            {tx(finishing.done)}
          </p>
        </section>
        <ol className="border-t-2 border-text">
          {all.map((step, index) => (
            <li
              key={index}
              className={cx(
                "flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-border",
                narrow ? "py-4" : "py-6"
              )}
            >
              <div className="flex min-w-0 flex-[1_1_16rem] gap-4">
                <span className={cx("shrink-0 text-accent tabular-nums", narrow ? "text-title" : "text-hero")}>
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <h2 className={narrow ? "text-title text-text" : "text-hero text-text"}>{tx(step.title)}</h2>
                  <p className={cx("mt-1 text-text", narrow ? "text-body" : "text-step font-normal")}>
                    {tx(step.detail)}
                  </p>
                </div>
              </div>
              {step.minutes === undefined ? null : <StepTimer minutes={step.minutes} />}
            </li>
          ))}
        </ol>
      </main>
      <footer className={cx("sticky bottom-0 flex gap-3 border-t border-border bg-surface pt-3 pb-5", gutter)}>
        <BigAction label={w.eaten} className="flex-1" onPress={toPlan} />
        <Button variant="ghost" onClick={toPlan}>
          {w.close}
        </Button>
      </footer>
    </div>
  )
}
