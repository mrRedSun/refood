import {
  BookOpen,
  Button,
  Check,
  ChefHat,
  ChevronRight,
  cx,
  formatClock,
  Icon,
  LogOut,
  Pause,
  Play,
  Send,
  SegmentedControl,
  Sheet,
  TextField,
  Timer,
  type IconGlyph
} from "@refood/ui"
import { useState } from "react"
import { BigAction, ChefNote, DishMark, Meter } from "./parts.tsx"
import { dishOf, steps, type PrepStep, type StepFood } from "./sample.ts"
import type { Cook, Running } from "./useCook.ts"
import { StepTimer } from "./StepTimer.tsx"
import { useWords } from "./words.ts"

export type Size = "near" | "far"

/** The dishes a step is for, by their signs and names. */
export const StepDishes = ({ step }: { readonly step: PrepStep }) => {
  const { tx } = useWords()
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-body font-semibold text-text-muted">
      {step.dishes.map((dish) => (
        <span key={dish} className="inline-flex items-center gap-2">
          <DishMark dish={dish} size="sm" />
          {step.dishes.length === 1 ? tx(dishOf(dish).name) : tx(dishOf(dish).short)}
        </span>
      ))}
    </p>
  )
}

/** One food of a step: how much in all, and how it splits when several dishes share it. */
const FoodLine = ({ food, step, size }: { readonly food: StepFood; readonly step: PrepStep; readonly size: Size }) => {
  const { tx } = useWords()
  const shared = food.uses.length > 1
  const only = food.uses.length === 1 && step.dishes.length > 1 ? food.uses[0] : undefined
  return (
    <li className="col-span-2 grid grid-cols-subgrid items-baseline">
      <span
        className={cx(
          "text-right font-bold whitespace-nowrap tabular-nums text-text",
          size === "far" ? "text-title" : "text-body"
        )}
      >
        {tx(food.amount)}
      </span>
      <span className={cx("flex min-w-0 flex-col text-text", size === "far" ? "text-title font-normal" : "text-body")}>
        <span>
          {only === undefined ? null : <DishMark dish={only.dish} size="sm" className="mr-2 align-[-0.3em]" />}
          {tx(food.name)}
          {food.hint === undefined ? null : (
            <span className={cx("text-text-muted", size === "far" ? "text-body" : "text-callout")}>
              , {tx(food.hint)}
            </span>
          )}
        </span>
        {shared ? (
          <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            {food.uses.map((use) => (
              <span
                key={use.dish}
                className={cx(
                  "inline-flex items-center gap-1.5 whitespace-nowrap",
                  size === "far" ? "text-body" : "text-callout"
                )}
              >
                <DishMark dish={use.dish} size="sm" />
                <b className="font-semibold tabular-nums">{tx(use.amount)}</b>
                <span className="text-text-muted">{tx(dishOf(use.dish).short)}</span>
              </span>
            ))}
          </span>
        ) : null}
      </span>
    </li>
  )
}

export const Foods = ({ step, size }: { readonly step: PrepStep; readonly size: Size }) =>
  step.foods.length === 0 ? null : (
    <ul
      className={cx(
        "grid content-start grid-cols-[auto_minmax(0,1fr)]",
        size === "far" ? "gap-x-4 gap-y-3.5" : "gap-x-3 gap-y-2"
      )}
    >
      {step.foods.map((food, index) => (
        <FoodLine key={index} food={food} step={step} size={size} />
      ))}
    </ul>
  )

export const Actions = ({ step, size }: { readonly step: PrepStep; readonly size: Size }) => {
  const { tx } = useWords()
  return (
    <ol
      className={cx(
        "flex flex-col text-text",
        size === "far"
          ? "gap-5 text-section font-medium xl:gap-6 xl:text-display xl:font-medium"
          : "gap-3 text-title font-medium"
      )}
    >
      {step.actions.map((action, index) => (
        <li key={index} className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="min-w-0 flex-[1_1_12rem]">{tx(action)}</span>
          {action.minutes === undefined ? null : <StepTimer minutes={action.minutes} />}
        </li>
      ))}
    </ol>
  )
}

export const Note = ({ step }: { readonly step: PrepStep }) => {
  const { w, tx } = useWords()
  return step.note === undefined ? null : <ChefNote label={w.chefNote}>{tx(step.note)}</ChefNote>
}

/** Done, or start the timer of what was just put on the heat. Either way one press. */
export const Advance = ({ cook, className }: { readonly cook: Cook; readonly className?: string }) => {
  const { w, tx } = useWords()
  const next = steps[cook.step + 1]
  return (
    <BigAction
      label={cook.starts === undefined ? w.done : w.startRun(tx(cook.starts.name), cook.starts.minutes)}
      after={next === undefined ? w.lastStep : w.nextIs(tx(next.title))}
      onPress={cook.advance}
      {...(className === undefined ? {} : { className })}
    />
  )
}

/** What has to be seen to now. It comes before the step, which waits under it. */
export const RungNotice = ({ cook, size }: { readonly cook: Cook; readonly size: Size }) => {
  const { w, tx } = useWords()
  return (
    <div role="alert" className="contents">
      {cook.rung.map((entry) => (
        <section
          key={entry.run.id}
          className={cx(
            "flex flex-wrap items-center gap-x-6 gap-y-3 bg-warning-soft text-on-warning-soft",
            size === "far" ? "px-8 py-3.5" : "px-5 py-3"
          )}
        >
          <div className="flex min-w-0 flex-[1_1_18rem] flex-col gap-0.5">
            <p className="flex items-center gap-2 text-callout font-semibold">
              <Icon icon={Timer} size={18} />
              {w.rung}
            </p>
            <h2 className={size === "far" ? "text-section" : "text-title"}>{tx(entry.run.then)}</h2>
            <p className="text-body">{tx(entry.run.check)}</p>
          </div>
          <div className={cx("flex gap-3", size === "near" && "w-full")}>
            <button
              type="button"
              onClick={() => {
                cook.extend(entry, 5)
              }}
              className="min-h-16 flex-1 cursor-pointer rounded-tall border-2 border-current px-5 text-headline whitespace-nowrap active:scale-[0.97]"
            >
              {w.more(5)}
            </button>
            <button
              type="button"
              onClick={() => {
                cook.end(entry.run.id)
              }}
              className="inline-flex min-h-16 flex-1 cursor-pointer items-center justify-center gap-2 rounded-tall bg-on-warning-soft px-7 text-headline whitespace-nowrap text-warning-soft active:scale-[0.97]"
            >
              <Icon icon={Check} size={24} />
              {w.gotIt}
            </button>
          </div>
        </section>
      ))}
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
export const Tools = ({ cook, onPause }: { readonly cook: Cook; readonly onPause: () => void }) => {
  const { w } = useWords()
  return (
    <div className="flex shrink-0 gap-2">
      <Tool icon={LogOut} text={w.tools.leave} label={w.pause} onPress={onPause} />
      <Tool
        icon={BookOpen}
        text={w.tools.steps}
        label={w.allSteps}
        onPress={() => {
          cook.setSheet({ _tag: "Steps" })
        }}
      />
      <Tool
        icon={ChefHat}
        text={w.tools.chef}
        label={w.askChef}
        onPress={() => {
          cook.setSheet({ _tag: "Chef" })
        }}
      />
    </div>
  )
}

export const clockOf = (entry: Running): string => formatClock(entry.left)
export const shareOf = (entry: Running): number => 1 - entry.left / entry.state.durationMs

/** The timers of a screen without a rail: each a clock, the soonest first. */
export const ClockRow = ({ cook, size }: { readonly cook: Cook; readonly size: Size }) => {
  const { w, tx } = useWords()
  // Four clocks still stand side by side on a phone, in smaller figures.
  const tight = size === "near" && cook.calm.length > 3
  return cook.calm.length === 0 ? (
    <p className="text-callout text-text-muted">{w.nothingOn}</p>
  ) : (
    <ul className={cx("grid auto-cols-fr grid-flow-col", size === "far" ? "gap-8" : tight ? "gap-3" : "gap-4")}>
      {cook.calm.map((entry) => (
        <li key={entry.run.id} className="min-w-0">
          <button
            type="button"
            aria-label={w.timerMenu(tx(entry.run.name))}
            onClick={() => {
              cook.setSheet({ _tag: "Timer", run: entry.run.id })
            }}
            className="flex w-full cursor-pointer flex-col gap-1 text-left"
          >
            <span
              className={cx(
                "font-bold tabular-nums text-text",
                size === "far" ? "text-poster" : tight ? "text-title" : "text-section"
              )}
            >
              {clockOf(entry)}
              {tight ? null : <Icon icon={ChevronRight} size={18} className="ml-0.5 inline text-text-muted" />}
            </span>
            <Meter share={shareOf(entry)} className="w-full" />
            <span className={cx("w-full text-text", size === "far" ? "text-headline" : "text-footnote font-medium")}>
              {entry.state._tag === "Paused" ? w.paused : tx(entry.run.name)}
            </span>
            {size === "far" ? <span className="text-callout text-text-muted">{tx(entry.run.where)}</span> : null}
          </button>
        </li>
      ))}
    </ul>
  )
}

const TimerSheet = ({ cook }: { readonly cook: Cook }) => {
  const { w, tx } = useWords()
  const { sheet } = cook
  const entry = sheet._tag === "Timer" ? cook.running.find(({ run }) => run.id === sheet.run) : undefined
  return (
    <Sheet
      open={entry !== undefined}
      onClose={cook.close}
      title={entry === undefined ? "" : tx(entry.run.name)}
      closeLabel={w.close}
    >
      {entry === undefined ? null : (
        <div className="flex flex-col gap-5 pb-4">
          <div>
            <p className="text-poster tabular-nums text-text">{clockOf(entry)}</p>
            <p className="mt-1 text-body text-text-muted">{tx(entry.run.where)}</p>
          </div>
          <p className="text-body text-text">
            <b className="font-semibold">{tx(entry.run.then)}.</b> {tx(entry.run.check)}
          </p>
          <div className="grid grid-cols-2 gap-3">
            {([-1, 5] as const).map((change) => (
              <Button
                key={change}
                size="lg"
                variant="secondary"
                onClick={() => {
                  cook.extend(entry, change)
                }}
              >
                {change < 0 ? w.less(-change) : w.plus(change)}
              </Button>
            ))}
            <Button
              size="lg"
              variant="secondary"
              icon={entry.state._tag === "Paused" ? Play : Pause}
              onClick={() => {
                cook.toggle(entry)
              }}
            >
              {entry.state._tag === "Paused" ? w.timerResume : w.timerPause}
            </Button>
            <Button
              size="lg"
              onClick={() => {
                cook.end(entry.run.id)
              }}
            >
              {w.timerStop}
            </Button>
          </div>
        </div>
      )}
    </Sheet>
  )
}

const StepsSheet = ({ cook }: { readonly cook: Cook }) => {
  const { w, tx } = useWords()
  const [tab, setTab] = useState<"steps" | "foods">("steps")
  return (
    <Sheet open={cook.sheet._tag === "Steps"} onClose={cook.close} title={w.title} closeLabel={w.close} desktop="panel">
      <SegmentedControl
        label={w.title}
        value={tab}
        options={[
          { value: "steps", label: w.allSteps },
          { value: "foods", label: w.everything }
        ]}
        onChange={setTab}
      />
      <ol className="flex flex-col py-3">
        {steps.map((step, index) => (
          <li key={index}>
            {step.section === steps[index - 1]?.section ? null : (
              <h3 className="pt-4 pb-1 text-footnote font-semibold text-text-muted">{tx(step.section)}</h3>
            )}
            <button
              type="button"
              aria-current={index === cook.step ? "step" : undefined}
              onClick={() => {
                cook.goTo(index)
              }}
              className={cx(
                "flex min-h-13 w-full cursor-pointer items-baseline gap-3 py-2.5 text-left text-body",
                index === cook.step ? "font-bold text-text" : index < cook.step ? "text-text-muted" : "text-text"
              )}
            >
              <span className="w-6 shrink-0 text-right text-accent tabular-nums">{index + 1}</span>
              <span className="min-w-0 flex-1">{tx(step.title)}</span>
              {index < cook.step ? (
                <Icon icon={Check} size={18} className="self-center text-accent" />
              ) : (
                <span className="text-callout font-normal text-text-muted tabular-nums">{w.minutes(step.minutes)}</span>
              )}
            </button>
            {tab === "foods" && step.foods.length > 0 ? (
              <div className="pb-4 pl-9">
                <Foods step={step} size="near" />
              </div>
            ) : null}
          </li>
        ))}
      </ol>
    </Sheet>
  )
}

const AskSheet = ({ cook }: { readonly cook: Cook }) => {
  const { w } = useWords()
  const [text, setText] = useState("")
  const [asked, setAsked] = useState<string>()
  return (
    <Sheet
      open={cook.sheet._tag === "Chef"}
      onClose={cook.close}
      title={w.askChef}
      closeLabel={w.close}
      desktop="panel"
    >
      <div className="flex flex-col gap-3 pb-4">
        <p className="text-body text-text-muted">{w.askHint}</p>
        {w.asks.map((ask) => (
          <Button
            key={ask}
            size="lg"
            variant="secondary"
            onClick={() => {
              setAsked(ask)
            }}
          >
            {ask}
          </Button>
        ))}
        <TextField label={w.askField} value={text} onValueChange={setText} />
        <Button
          size="lg"
          icon={Send}
          disabled={text.trim() === ""}
          onClick={() => {
            setAsked(text.trim())
            setText("")
          }}
        >
          {w.send}
        </Button>
        {asked === undefined ? null : (
          <div role="status" className="flex flex-col gap-2 pt-2">
            <p className="self-end rounded-control bg-accent-soft px-4 py-2.5 text-body text-on-accent-soft">{asked}</p>
            <p className="text-body text-text-muted">{w.asked}</p>
          </div>
        )}
      </div>
    </Sheet>
  )
}

export const CookSheets = ({ cook }: { readonly cook: Cook }) => (
  <>
    <TimerSheet cook={cook} />
    <StepsSheet cook={cook} />
    <AskSheet cook={cook} />
  </>
)
