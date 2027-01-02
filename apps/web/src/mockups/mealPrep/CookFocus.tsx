import { ChevronLeft, ChevronRight, cx, Icon, Timer } from "@refood/ui"
import {
  Actions,
  Advance,
  ClockRow,
  clockOf,
  CookSheets,
  Foods,
  Note,
  RungNotice,
  shareOf,
  StepDishes,
  Tools
} from "./cookParts.tsx"
import { Meter } from "./parts.tsx"
import { steps } from "./sample.ts"
import type { Cook } from "./useCook.ts"
import { useShape } from "./view.ts"
import { useWords } from "./words.ts"

/** How far the cooking is: one mark a step, in the groups the chef gave them. */
const Progress = ({ cook }: { readonly cook: Cook }) => (
  <div aria-hidden="true" className="flex w-full gap-1">
    {steps.map((_, index) => (
      <span
        key={index}
        className={cx(
          "h-1.5 flex-1 rounded-tag",
          index < cook.step ? "bg-accent" : index === cook.step ? "bg-text" : "bg-track"
        )}
      />
    ))}
  </div>
)

const Standing = ({ cook }: { readonly cook: Cook }) => {
  const { w, length } = useWords()
  return (
    <p className="flex flex-wrap gap-x-3 text-callout text-text-muted tabular-nums">
      <b className="font-semibold text-text">{w.stepOf(cook.step + 1, steps.length)}</b>
      <span>{w.left(length(cook.minutesLeft))}</span>
    </p>
  )
}

const BackButton = ({ cook }: { readonly cook: Cook }) => {
  const { w } = useWords()
  return (
    <button
      type="button"
      aria-label={w.back}
      title={w.back}
      disabled={cook.step === 0}
      onClick={cook.back}
      className="grid size-18 shrink-0 cursor-pointer place-items-center rounded-tall bg-surface-muted text-text transition-transform active:scale-[0.97] disabled:opacity-40"
    >
      <Icon icon={ChevronLeft} size={28} />
    </button>
  )
}

/** What will ask for the cook, in order: steps, and in bold the things on the heat that will be ready. */
const ComingUp = ({ cook, count }: { readonly cook: Cook; readonly count: number }) => {
  const { w, tx, foodLine } = useWords()
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-headline text-text-muted">{w.comingUp}</h2>
      <ol className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
        {cook.coming.slice(0, count).map((entry) => (
          <li
            key={entry._tag === "Step" ? entry.index : entry.running.run.id}
            className="col-span-2 grid grid-cols-subgrid items-baseline"
          >
            <span className="text-right text-body tabular-nums text-text-muted">
              {w.inMinutes(Math.max(1, entry.inMinutes))}
            </span>
            <span className={cx("text-body text-text", entry._tag === "Ends" && "font-semibold")}>
              {entry._tag === "Step" ? (
                tx(steps[entry.index]?.title ?? cook.current.title)
              ) : (
                <>
                  <Icon icon={Timer} size={18} className="mr-1.5 inline align-[-0.2em] text-accent" />
                  {tx(entry.running.run.then)}
                </>
              )}
              {entry._tag === "Step" && entry.index === cook.step + 1 ? (
                <span className="block text-callout text-text-muted">
                  {steps[entry.index]?.foods.map(foodLine).join(", ")}
                </span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/** On a phone: what to take out for the next step, under the one at hand. */
const NextFoods = ({ cook }: { readonly cook: Cook }) => {
  const { w, tx, foodLine } = useWords()
  const next = steps[cook.step + 1]
  return next === undefined || next.foods.length === 0 ? null : (
    <p className="border-t border-border pt-4 text-callout text-text-muted">
      <b className="block font-semibold text-text">{w.nextIs(tx(next.title))}</b>
      {next.foods.map(foodLine).join(", ")}
    </p>
  )
}

/** Everything that cooks by itself, and what comes up, in the order it will ask for the cook. */
const Rail = ({ cook }: { readonly cook: Cook }) => {
  const { w, tx } = useWords()
  return (
    <aside className="flex w-96 shrink-0 flex-col gap-8 overflow-y-auto bg-surface-muted px-7 py-6 xl:w-112 xl:px-9">
      <section className="flex flex-col gap-5">
        <h2 className="text-headline text-text-muted">{w.cookingNow}</h2>
        {cook.calm.length === 0 ? <p className="text-body text-text">{w.nothingOn}</p> : null}
        {cook.calm.map((entry) => (
          <button
            key={entry.run.id}
            type="button"
            aria-label={w.timerMenu(tx(entry.run.name))}
            onClick={() => {
              cook.setSheet({ _tag: "Timer", run: entry.run.id })
            }}
            className="flex cursor-pointer flex-col gap-2 text-left"
          >
            <span className="flex w-full items-start justify-between gap-3">
              <span className="flex min-w-0 flex-col pb-1">
                <span className="text-step text-text">
                  {tx(entry.run.name)}
                  <Icon icon={ChevronRight} size={18} className="ml-1 inline align-[-0.15em] text-text-muted" />
                </span>
                <span className="text-callout text-text-muted">{tx(entry.run.where)}</span>
              </span>
              <span className="text-poster tabular-nums text-text">{clockOf(entry)}</span>
            </span>
            <Meter share={shareOf(entry)} className="w-full" />
          </button>
        ))}
      </section>
      <ComingUp cook={cook} count={5} />
    </aside>
  )
}

const Wide = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const { tx } = useWords()
  return (
    <div className="flex h-dvh bg-surface">
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-3 px-8 pt-5">
          <div className="flex min-w-0 flex-1 flex-col gap-2 pr-4">
            <Standing cook={cook} />
            <Progress cook={cook} />
          </div>
          <Tools cook={cook} onPause={onPause} />
        </header>
        <div className="pt-5 empty:hidden">{cook.rung.length === 0 ? null : <RungNotice cook={cook} size="far" />}</div>
        <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto fade-more px-8 pt-7 pb-10">
          <div className="flex flex-col gap-3">
            <StepDishes step={cook.current} />
            <h1 className="text-poster text-text">{tx(cook.current.title)}</h1>
          </div>
          <div
            className={cx(
              "grid gap-x-10 gap-y-7",
              cook.current.foods.length > 0 && "grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
            )}
          >
            <Foods step={cook.current} size="far" />
            <div className="flex flex-col gap-7">
              <Actions step={cook.current} size="far" />
              <Note step={cook.current} />
            </div>
          </div>
        </div>
        <footer className="flex gap-3 px-8 pt-2 pb-6">
          <BackButton cook={cook} />
          <Advance cook={cook} className="flex-1" />
        </footer>
      </main>
      <Rail cook={cook} />
      <CookSheets cook={cook} />
    </div>
  )
}

const Narrow = ({
  cook,
  onPause,
  upright
}: {
  readonly cook: Cook
  readonly onPause: () => void
  readonly upright: boolean
}) => {
  const { tx } = useWords()
  const size = upright ? "far" : "near"
  const gutter = upright ? "px-8" : "px-5"
  return (
    <div className="flex h-dvh flex-col bg-surface">
      <header
        className={cx("flex flex-col bg-surface-muted", gutter, upright ? "gap-5 pt-5 pb-6" : "gap-3 pt-3 pb-3.5")}
      >
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Standing cook={cook} />
          </div>
          <Tools cook={cook} onPause={onPause} />
        </div>
        {upright ? <Progress cook={cook} /> : null}
        <ClockRow cook={cook} size={size} />
      </header>
      {cook.rung.length === 0 ? null : <RungNotice cook={cook} size={size} />}
      <main
        className={cx(
          "flex min-h-0 flex-1 flex-col overflow-y-auto fade-more",
          gutter,
          upright ? "gap-8 pt-8 pb-12" : "gap-5 pt-5 pb-10"
        )}
      >
        <div className="flex flex-col gap-2">
          <StepDishes step={cook.current} />
          <h1 className={cx("text-text", upright ? "text-poster" : "text-display")}>{tx(cook.current.title)}</h1>
        </div>
        <Foods step={cook.current} size={size} />
        <Actions step={cook.current} size={size} />
        <Note step={cook.current} />
        {upright ? (
          <div className="mt-auto border-t border-border pt-6">
            <ComingUp cook={cook} count={4} />
          </div>
        ) : (
          <NextFoods cook={cook} />
        )}
      </main>
      <footer className={cx("flex gap-3 border-t border-border bg-surface pt-3 pb-5", gutter)}>
        <BackButton cook={cook} />
        <Advance cook={cook} className="min-w-0 flex-1" />
      </footer>
      <CookSheets cook={cook} />
    </div>
  )
}

/** Layout A: one step on a stage, and a rail with the clocks and what they lead to. */
export const CookFocus = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const shape = useShape()
  return shape === "wide" ? (
    <Wide cook={cook} onPause={onPause} />
  ) : (
    <Narrow cook={cook} onPause={onPause} upright={shape === "upright"} />
  )
}

export { BackButton, Standing }
