// The clocks of a MealPrep: what cooks by itself, what rings, and what comes up.
import { Check, ChevronRight, cx, formatClock, Icon, Timer } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { cueOf, type Cooking } from "../model/clocks.ts"
import { Meter } from "../parts.tsx"
import { useFoodsLine, type Distance } from "./StepParts.tsx"
import type { Cook } from "./useCook.ts"

const shareOf = ({ leftMs, state }: Cooking): number => 1 - leftMs / state.durationMs

const timeSize = { near: "text-section", counter: "text-poster", far: "text-poster" } as const

/** One clock. Tapping it offers to change it. */
const Clock = ({
  cook,
  entry,
  distance,
  tight = false
}: {
  readonly cook: Cook
  readonly entry: Cooking
  readonly distance: Distance
  readonly tight?: boolean
}) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const { leftMs, state, step, timer } = entry
  const still = state._tag === "Running" ? undefined : state._tag === "Paused" ? t.timer.paused : t.timer.standing
  return (
    <button
      type="button"
      aria-label={`${words.timerMenu(timer.name)}, ${formatClock(leftMs)}`}
      onClick={() => {
        cook.timers.open(String(step))
      }}
      className={cx("flex w-full cursor-pointer text-left", distance === "far" ? "flex-col gap-2" : "flex-col gap-1")}
    >
      {distance === "far" ? (
        <span className="flex w-full items-start justify-between gap-3">
          <span className="flex min-w-0 flex-col pb-1">
            <span className="text-step text-text">
              {timer.name}
              <Icon icon={ChevronRight} size={18} className="ml-1 inline align-[-0.15em] text-text-muted" />
            </span>
            <span className="text-callout text-text-muted">{still ?? timer.where}</span>
          </span>
          <span className="text-poster text-text tabular-nums">{formatClock(leftMs)}</span>
        </span>
      ) : (
        <span className={cx("font-bold text-text tabular-nums", tight ? "text-title" : timeSize[distance])}>
          {formatClock(leftMs)}
          {tight ? null : <Icon icon={ChevronRight} size={18} className="ml-0.5 inline text-text-muted" />}
        </span>
      )}
      <Meter share={shareOf(entry)} />
      {distance === "far" ? null : (
        <>
          <span
            className={cx(
              "w-full text-text",
              distance === "counter" ? "text-headline" : "line-clamp-2 text-footnote font-medium"
            )}
          >
            {distance === "near" ? (still ?? timer.name) : timer.name}
          </span>
          {distance === "counter" ? <span className="text-callout text-text-muted">{still ?? timer.where}</span> : null}
        </>
      )}
    </button>
  )
}

/** The clocks side by side, the soonest first, where there is no rail. */
export const ClockRow = ({ cook, distance }: { readonly cook: Cook; readonly distance: "near" | "counter" }) => {
  const { t } = useI18n()
  // Four clocks still stand side by side on a phone, in smaller figures.
  const tight = distance === "near" && cook.calm.length > 3
  return cook.calm.length === 0 ? (
    <p className="text-callout text-text-muted">{t.mealPrep.nothingOn}</p>
  ) : (
    <ul
      aria-label={t.mealPrep.cookingNow}
      className={cx("grid auto-cols-fr grid-flow-col", distance === "counter" ? "gap-8" : tight ? "gap-3" : "gap-4")}
    >
      {cook.calm.map((entry) => (
        <li key={entry.step} className="min-w-0">
          <Clock cook={cook} entry={entry} distance={distance} tight={tight} />
        </li>
      ))}
    </ul>
  )
}

/** What will ask for the cook, in order: steps, and in bold what will be ready by then. */
export const ComingUp = ({
  cook,
  count,
  distance
}: {
  readonly cook: Cook
  readonly count: number
  readonly distance: Distance
}) => {
  const size = distance === "far" ? "text-body xl:text-title xl:font-normal" : "text-body"
  const { t } = useI18n()
  const foods = useFoodsLine()
  const coming = cook.ahead.coming.slice(0, count)
  const nextStep = coming.find((entry) => entry._tag === "Step")
  return coming.length === 0 ? null : (
    <section className="flex flex-col gap-3">
      <h2 className="text-headline text-text-muted">{t.mealPrep.comingUp}</h2>
      <ol className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3">
        {coming.map((entry) => (
          <li
            key={entry._tag === "Step" ? `step:${String(entry.index)}` : `ends:${String(entry.cooking.step)}`}
            className="col-span-2 grid grid-cols-subgrid items-baseline"
          >
            <span className={cx("text-right text-text-muted tabular-nums", size)}>
              {t.mealPrep.inMinutes(Math.max(1, Math.round(entry.inMinutes)))}
            </span>
            {entry._tag === "Step" ? (
              <span className={cx("min-w-0 text-text", size)}>
                {entry.step.title}
                {entry === nextStep ? (
                  <span className="block text-callout text-text-muted">{foods(cook.content.steps, entry.index)}</span>
                ) : null}
              </span>
            ) : (
              <span className={cx("min-w-0 text-text", size, "font-semibold xl:font-semibold")}>
                <Icon icon={Timer} size={18} className="mr-1.5 inline align-[-0.2em] text-accent" />
                {cueOf(entry.cooking.timer)}
              </span>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}

/** Everything that cooks by itself, and what comes up, in the order it will ask for the cook. */
export const Rail = ({ cook, hidden }: { readonly cook: Cook; readonly hidden: boolean }) => {
  const { t } = useI18n()
  return (
    <aside
      aria-label={t.mealPrep.cookingNow}
      className={cx(
        "w-96 shrink-0 flex-col gap-8 overflow-y-auto bg-surface-muted px-7 py-6 xl:w-112 xl:px-9",
        hidden ? "hidden" : "flex"
      )}
    >
      <section className="flex flex-col gap-5">
        <h2 className="text-headline text-text-muted">{t.mealPrep.cookingNow}</h2>
        {cook.calm.length === 0 ? <p className="text-body text-text">{t.mealPrep.nothingOn}</p> : null}
        {cook.calm.map((entry) => (
          <Clock key={entry.step} cook={cook} entry={entry} distance="far" />
        ))}
      </section>
      <ComingUp cook={cook} count={5} distance="far" />
    </aside>
  )
}

/**
 * What has to be seen to now, above the step. On a phone it takes one row, so that the step under it
 * can still be read.
 */
export const RungNotice = ({ cook, distance }: { readonly cook: Cook; readonly distance: Distance }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const near = distance === "near"
  const button = near
    ? "min-h-11 rounded-control px-3 text-callout font-semibold"
    : "min-h-16 rounded-tall px-7 text-headline"
  return (
    <div role="alert" className="shrink-0">
      {cook.rung.map((entry) => (
        <section
          key={entry.step}
          className={cx(
            "flex items-center bg-warning-soft text-on-warning-soft",
            near ? "gap-3 px-5 py-2" : "gap-6 px-8 py-3.5"
          )}
        >
          <div className="min-w-0 flex-1">
            <p className={near ? "sr-only" : "flex items-center gap-2 text-callout font-semibold"}>
              {near ? null : <Icon icon={Timer} size={18} />}
              {words.timeUp}
            </p>
            <h2 className={near ? "text-callout font-bold" : "text-section"}>{cueOf(entry.timer)}</h2>
          </div>
          <div className={cx("flex shrink-0", near ? "gap-2" : "gap-3")}>
            <button
              type="button"
              aria-label={`${words.more(5)}: ${entry.timer.name}`}
              onClick={() => {
                cook.timers.actions.extend(String(entry.step), 5)
              }}
              className={cx("cursor-pointer border-2 border-current whitespace-nowrap active:scale-[0.97]", button)}
            >
              {near ? words.plus(5) : words.more(5)}
            </button>
            <button
              type="button"
              aria-label={`${words.gotIt}: ${cueOf(entry.timer)}`}
              onClick={() => {
                cook.timers.actions.clear(String(entry.step))
              }}
              className={cx(
                "inline-flex cursor-pointer items-center justify-center gap-2 bg-on-warning-soft whitespace-nowrap text-warning-soft active:scale-[0.97]",
                button
              )}
            >
              <Icon icon={Check} size={near ? 20 : 24} />
              {near ? null : words.gotIt}
            </button>
          </div>
        </section>
      ))}
    </div>
  )
}
