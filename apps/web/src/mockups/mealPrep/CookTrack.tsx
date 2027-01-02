import { BookOpen, Check, ChefHat, cx, FloatingButton, Icon, IconButton, Pause, Timer } from "@refood/ui"
import { useEffect, useRef } from "react"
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
  StepDishes
} from "./cookParts.tsx"
import { BackButton, Standing } from "./CookFocus.tsx"
import { Meter } from "./parts.tsx"
import { runs, steps, type Run, type RunId } from "./sample.ts"
import type { Cook, Running } from "./useCook.ts"
import { useMediaQuery } from "../../app/layout.tsx"
import { useShape } from "./view.ts"
import { useWords } from "./words.ts"

/** The step before which something on the heat ends: never one that is already past. */
const endsBefore = (entry: Running, step: number): number => Math.max(step + 1, entry.run.until)

const Tools = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const { w } = useWords()
  return (
    <>
      <IconButton size="lg" variant="filled" icon={Pause} label={w.pause} onClick={onPause} />
      <IconButton
        size="lg"
        variant="filled"
        icon={BookOpen}
        label={w.allSteps}
        onClick={() => {
          cook.setSheet({ _tag: "Steps" })
        }}
      />
      <IconButton
        size="lg"
        variant="filled"
        icon={ChefHat}
        label={w.askChef}
        onClick={() => {
          cook.setSheet({ _tag: "Chef" })
        }}
      />
    </>
  )
}

/**
 * The cooking as a strip that moves left: the step in hand is wide, those that follow stand beside it,
 * and each thing on the heat is a band that ends at the step it will interrupt.
 */
const Strip = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const { w, tx } = useWords()
  const ahead = useMediaQuery("(min-width: 84rem)") ? 4 : 3
  const following = steps.slice(cook.step + 1, cook.step + 1 + ahead)
  const columns = `minmax(0,1fr) repeat(${String(following.length)}, 10.5rem)`
  return (
    <div className="flex h-dvh flex-col bg-surface">
      <header className="flex items-center gap-3 px-8 pt-4 pb-3">
        <div className="flex-1">
          <Standing cook={cook} />
        </div>
        <Tools cook={cook} onPause={onPause} />
      </header>
      {cook.rung.length === 0 ? null : <RungNotice cook={cook} size="far" />}
      <div className="grid gap-y-2 bg-surface-muted py-4" style={{ gridTemplateColumns: columns }}>
        {cook.calm.length === 0 ? (
          <p className="col-span-full px-8 py-4 text-body text-text-muted">{w.nothingOn}</p>
        ) : null}
        {cook.calm.map((entry) => {
          const last = endsBefore(entry, cook.step) - cook.step
          const beyond = last > following.length + 1
          return (
            <button
              key={entry.run.id}
              type="button"
              aria-label={w.timerMenu(tx(entry.run.name))}
              style={{ gridColumn: `1 / span ${String(Math.min(last, following.length + 1))}` }}
              onClick={() => {
                cook.setSheet({ _tag: "Timer", run: entry.run.id })
              }}
              className={cx(
                "flex min-h-14 cursor-pointer items-center gap-5 bg-accent-soft py-1.5 pr-4 pl-8 text-left text-on-accent-soft",
                !beyond && "rounded-r-tall"
              )}
            >
              <span className="w-28 shrink-0 text-hero tabular-nums">{clockOf(entry)}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="text-step">{tx(entry.run.name)}</span>
                <Meter share={shareOf(entry)} />
              </span>
              <span className="w-36 shrink-0 text-right text-callout font-semibold">{tx(entry.run.then)}</span>
            </button>
          )
        })}
      </div>
      <div className="grid min-h-0 flex-1" style={{ gridTemplateColumns: columns }}>
        <main className="flex min-h-0 min-w-0 flex-col">
          <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-8 pt-6 pb-4">
            <div className="flex flex-col gap-2">
              <StepDishes step={cook.current} />
              <h1 className="text-hero text-text">{tx(cook.current.title)}</h1>
            </div>
            <div className={cx("grid gap-x-8 gap-y-5", cook.current.foods.length > 0 && "grid-cols-2")}>
              <Foods step={cook.current} size="near" />
              <div className="flex flex-col gap-5">
                <Actions step={cook.current} size="near" />
                <Note step={cook.current} />
              </div>
            </div>
          </div>
          <footer className="flex gap-3 px-8 pb-6">
            <BackButton cook={cook} />
            <Advance cook={cook} className="flex-1" />
          </footer>
        </main>
        {following.map((step, offset) => (
          <section
            key={offset}
            className="flex min-w-0 flex-col gap-2 overflow-hidden border-l border-border px-4 pt-6"
          >
            <p className="text-callout text-text-muted tabular-nums">
              {offset === 0 ? w.next : String(cook.step + 2 + offset)}, {w.minutes(step.minutes)}
            </p>
            <h2 className={cx("text-step hyphens-auto", offset === 0 ? "text-text" : "text-text-muted")}>
              {tx(step.title)}
            </h2>
            <ul className="flex flex-col gap-1 pt-1 text-callout text-text-muted">
              {step.foods.map((food, index) => (
                <li key={index}>{tx(food.name)}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <CookSheets cook={cook} />
    </div>
  )
}

const laneOf: Readonly<Record<RunId, number>> = { sauce: 0, chicken: 1, curry: 1, soup: 2, rice: 3 }
const lanes = [0, 1, 2, 3] as const

/** What runs beside one row of the list: a line for each thing on the heat or planned to be. */
const Lanes = ({
  cook,
  row,
  part,
  ended,
  ends
}: {
  readonly cook: Cook
  readonly row: number
  readonly part: "step" | "end"
  /** What already stopped in the rows just above. */
  readonly ended: readonly Run[]
  /** What stops in this row. */
  readonly ends: Run | undefined
}) => (
  <span aria-hidden="true" className="flex w-9 shrink-0 justify-between self-stretch">
    {lanes.map((lane) => {
      const run = runs.find(
        (candidate) =>
          laneOf[candidate.id] === lane &&
          !ended.includes(candidate) &&
          candidate.from <= row &&
          (part === "step" ? row < candidate.until : row <= candidate.until && candidate.from < row)
      )
      const on = run !== undefined && cook.running.some((entry) => entry.run.id === run.id)
      const begins = part === "step" && run?.from === row
      const stops = run !== undefined && run === ends
      return (
        <span
          key={lane}
          className={cx(
            "w-1.5",
            run === undefined ? "" : on ? "bg-accent" : "bg-track",
            begins && "mt-6 rounded-t-tag",
            stops && "mb-5 rounded-b-tag"
          )}
        />
      )
    })}
  </span>
)

/** The whole sequence as one list. The step in hand is open, and lines beside it show what runs how long. */
const List = ({
  cook,
  onPause,
  upright
}: {
  readonly cook: Cook
  readonly onPause: () => void
  readonly upright: boolean
}) => {
  const { w, tx } = useWords()
  const open = useRef<HTMLLIElement>(null)
  const gutter = upright ? "px-8" : "px-4"
  const size = upright ? "far" : "near"
  useEffect(() => {
    const row = open.current
    // The list alone: `scrollIntoView` would move the page as well.
    row?.closest("main")?.scrollTo({ top: row.offsetTop })
  }, [cook.step])
  return (
    <div className="flex h-dvh flex-col bg-surface">
      <header className={cx("flex flex-col gap-3 bg-surface-muted pt-3 pb-3.5", gutter)}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <Standing cook={cook} />
          </div>
          <FloatingButton icon={Pause} label={w.pause} onClick={onPause} />
          <FloatingButton
            icon={ChefHat}
            label={w.askChef}
            onClick={() => {
              cook.setSheet({ _tag: "Chef" })
            }}
          />
        </div>
        <ClockRow cook={cook} size={size} />
      </header>
      {cook.rung.length === 0 ? null : <RungNotice cook={cook} size={size} />}
      <main className={cx("relative min-h-0 flex-1 overflow-y-auto", gutter)}>
        <ol>
          {steps.map((step, index) => {
            const ending = runs.filter((run) => run.until === index && index > cook.step)
            const here = index === cook.step
            return (
              <li key={index} ref={index === Math.max(0, cook.step - 1) ? open : undefined}>
                {ending.map((run, order) => {
                  const entry = cook.running.find((candidate) => candidate.run.id === run.id)
                  return (
                    <div key={run.id} className="flex gap-4">
                      <Lanes cook={cook} row={index} part="end" ended={ending.slice(0, order)} ends={run} />
                      <p
                        className={cx(
                          "flex min-h-12 flex-1 items-center gap-3 border-t border-border py-2",
                          upright ? "text-body" : "text-callout",
                          entry === undefined ? "text-text-muted" : "font-semibold text-accent"
                        )}
                      >
                        <Icon icon={Timer} size={20} />
                        <span className="min-w-0 flex-1">{tx(run.then)}</span>
                        {entry === undefined ? null : <span className="tabular-nums">{clockOf(entry)}</span>}
                      </p>
                    </div>
                  )
                })}
                <div className="flex gap-4">
                  <Lanes cook={cook} row={index} part="step" ended={[]} ends={undefined} />
                  {here ? (
                    <article
                      aria-current="step"
                      className={cx(
                        "flex min-w-0 flex-1 flex-col border-t-2 border-text",
                        upright ? "gap-6 py-6" : "gap-4 py-4"
                      )}
                    >
                      <div className="flex flex-col gap-2">
                        <StepDishes step={step} />
                        <h1 className={cx("text-text", upright ? "text-poster" : "text-section")}>{tx(step.title)}</h1>
                      </div>
                      <Foods step={step} size={size} />
                      <Actions step={step} size={size} />
                      <Note step={step} />
                    </article>
                  ) : (
                    <button
                      type="button"
                      aria-label={`${w.jump}: ${tx(step.title)}`}
                      onClick={() => {
                        cook.goTo(index)
                      }}
                      className={cx(
                        "flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 border-t border-border py-3 text-left",
                        upright ? "text-step" : "text-headline",
                        index < cook.step ? "text-text-muted" : "text-text"
                      )}
                    >
                      <span className="min-w-0 flex-1">{tx(step.title)}</span>
                      {index < cook.step ? (
                        <Icon icon={Check} size={20} className="text-accent" />
                      ) : (
                        <span className="text-callout font-normal whitespace-nowrap text-text-muted">
                          {w.minutes(step.minutes)}
                        </span>
                      )}
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      </main>
      <footer className={cx("flex gap-3 border-t border-border bg-surface pt-3 pb-5", gutter)}>
        <BackButton cook={cook} />
        <Advance cook={cook} className="min-w-0 flex-1" />
      </footer>
      <CookSheets cook={cook} />
    </div>
  )
}

/** Layout B: the cooking drawn as a track, so that what runs is seen against the steps it runs beside. */
export const CookTrack = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const shape = useShape()
  return shape === "wide" ? (
    <Strip cook={cook} onPause={onPause} />
  ) : (
    <List cook={cook} onPause={onPause} upright={shape === "upright"} />
  )
}
