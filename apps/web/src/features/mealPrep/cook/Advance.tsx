// What moves the cooking of a MealPrep on, at the bottom of the screen: one press, large enough for an
// elbow, and for a step with a timer also the way to go on without it.
import type { PrepStep, PrepTimer } from "@refood/domain"
import { ArrowRight, Check, ChevronLeft, cx, formatClock, Icon, Play, Refrigerator, type IconGlyph } from "@refood/ui"
import { Option } from "effect"
import { useId } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { BigAction } from "../parts.tsx"
import type { Distance } from "./StepParts.tsx"
import type { Cook } from "./useCook.ts"

const BackButton = ({ cook, className }: { readonly cook: Cook; readonly className: string }) => {
  const words = useI18n().t.mealPrep
  return (
    <button
      type="button"
      aria-label={words.previous}
      title={words.previous}
      disabled={!cook.canGoBack}
      onClick={cook.back}
      className={cx(
        "grid shrink-0 cursor-pointer place-items-center rounded-tall bg-surface-muted text-text transition-transform active:scale-[0.97] disabled:cursor-default disabled:opacity-40",
        className
      )}
    >
      <Icon icon={ChevronLeft} size={28} />
    </button>
  )
}

interface Second {
  readonly label: string
  readonly icon?: IconGlyph
  readonly onPress: () => void
}

const press =
  "flex min-w-0 cursor-pointer items-center justify-center gap-2 rounded-tall px-3 text-center transition-[transform,opacity] duration-150 select-none active:scale-[0.985]"

/** What is timed and for how long, in figures to be read from the stove, with what to do about it. */
const TimedStep = ({
  cook,
  timer,
  distance,
  onStart,
  second
}: {
  readonly cook: Cook
  readonly timer: PrepTimer
  readonly distance: Distance
  readonly onStart: () => void
  readonly second: Second
}) => {
  const { t } = useI18n()
  const timed = useId()
  const size = distance === "near" ? "h-16 text-body font-semibold" : "h-18 text-headline"
  return (
    <div className="@container">
      <div className={cx("flex flex-col gap-3", distance === "far" && "@4xl:flex-row @4xl:items-center")}>
        <p
          id={timed}
          className={cx(
            "flex items-center justify-between gap-4",
            distance === "far" && "justify-start gap-6 @4xl:order-1 @4xl:mx-3"
          )}
        >
          <span className="flex min-w-0 flex-col">
            <span className="text-headline text-text">{timer.name}</span>
            {timer.where === undefined ? null : <span className="text-callout text-text-muted">{timer.where}</span>}
          </span>
          <span className="shrink-0 text-poster text-text tabular-nums">{formatClock(timer.seconds * 1000)}</span>
        </p>
        <div className={cx("flex gap-3", distance === "far" && "@4xl:contents")}>
          <BackButton cook={cook} className={distance === "near" ? "h-16 w-14" : "size-18"} />
          <button
            type="button"
            aria-describedby={timed}
            onClick={onStart}
            className={cx(
              press,
              size,
              "flex-[1.5] bg-primary text-on-primary shadow-card hover:opacity-90",
              distance === "far" && "@4xl:order-2"
            )}
          >
            <Icon icon={Play} size={22} className="shrink-0" />
            {t.timer.start}
          </button>
          <button
            type="button"
            onClick={second.onPress}
            className={cx(
              press,
              size,
              "flex-1 border border-border bg-surface text-balance text-text shadow-raised hover:bg-surface-muted",
              distance === "far" && "@4xl:order-3 @4xl:flex-none @4xl:px-6 @4xl:whitespace-nowrap"
            )}
          >
            {second.icon === undefined ? null : <Icon icon={second.icon} size={22} className="shrink-0" />}
            {second.label}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Done, or the timer of what was just put on the heat: started, or passed by. */
export const Advance = ({
  cook,
  step,
  distance
}: {
  readonly cook: Cook
  readonly step: PrepStep
  readonly distance: Distance
}) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const going = cook.going(step)
  const big = (icon: IconGlyph, label: string, after?: string) => (
    <div className="flex gap-3">
      <BackButton cook={cook} className="size-18" />
      <BigAction onPress={cook.advance} className="flex-1" icon={icon} label={label} after={after} />
    </div>
  )
  /** A timer passed by or taken away can still be started from its step. */
  const orLater = (later: Option.Option<PrepTimer>, icon: IconGlyph, label: string) =>
    Option.match(later, {
      onNone: () => big(icon, label),
      onSome: (timer) => (
        <TimedStep
          cook={cook}
          timer={timer}
          distance={distance}
          onStart={cook.startLater}
          second={{ label, onPress: cook.advance }}
        />
      )
    })
  switch (going._tag) {
    case "Return":
      return orLater(going.later, ArrowRight, words.backToStep(going.step + 1))
    case "PutAway":
      return orLater(going.later, Refrigerator, words.putAway)
    case "Start":
      return (
        <TimedStep
          cook={cook}
          timer={going.timer}
          distance={distance}
          onStart={cook.advance}
          second={{ label: distance === "near" ? t.timer.without : t.timer.goOnWithout, onPress: cook.passBy }}
        />
      )
    case "Done":
      return big(Check, words.done, Option.match(going.next, { onNone: () => words.lastStep, onSome: words.nextIs }))
  }
}
