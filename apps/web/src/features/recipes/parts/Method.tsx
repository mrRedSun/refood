import { afterAmount, stepParts, type RecipeContent, type RecipeStep, type StepUse } from "@refood/domain"
import { Check, cx, Icon, type IconGlyph, Info, TimerRing } from "@refood/ui"
import { Option } from "effect"
import { Fragment, type ReactNode } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { findDurations, splitDuration } from "../../cooking/model/duration.ts"
import { cueOf } from "../../cooking/model/session.ts"
import { formatAmount } from "../model/amounts.ts"
import { stepsStateAmounts } from "../model/linking.ts"
import { unnamedUses } from "../model/steps.ts"
import { useRecipeTimer } from "./timers.tsx"
import { UnverifiedMark } from "./UnverifiedMark.tsx"
import { stepId, type Chosen } from "./useChosen.ts"

export const useDurationText = () => {
  const { t } = useI18n()
  return (seconds: number): string => {
    const { hours, minutes, seconds: rest } = splitDuration(seconds)
    return t.kitchen.cooking.duration(hours, minutes, rest)
  }
}

/** A step's own length, in minutes, as a cook says it: "100 min". */
export const useStepLength = () => {
  const { t } = useI18n()
  return (seconds: number): string => t.kitchen.cooking.duration(0, Math.floor(seconds / 60), Math.round(seconds % 60))
}

export const useTimerLabels = () => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const duration = useDurationText()
  return (seconds: number) => ({
    start: words.startTimer(duration(seconds)),
    pause: words.timerPause,
    resume: words.timerResume,
    reset: words.timerReset,
    done: words.timerDone
  })
}

/** Words of a step that stand for an ingredient, with how much of it goes in here. */
const Named = ({
  content,
  use,
  words,
  chosen,
  again = false
}: {
  readonly content: RecipeContent
  readonly use: StepUse
  readonly words: string
  readonly chosen: Chosen
  /** The sentence named this use before, where its amount already stands. */
  readonly again?: boolean
}) => {
  const { t, locale } = useI18n()
  return (
    <button
      type="button"
      aria-pressed={chosen.isPinned(use.ingredient)}
      {...chosen.control(use.ingredient)}
      className="-my-1 inline cursor-pointer py-1 text-left font-semibold whitespace-normal"
    >
      <span lang={content.locale} className={chosen.isChosen(use.ingredient) ? "marker" : undefined}>
        {/* No-break spaces, so the amount never leaves the last word. */}
        {use.amount === undefined || again
          ? words
          : `${words}\u00a0${formatAmount(t, locale, use.amount).replaceAll(" ", "\u00a0")}`}
      </span>
      {use.amount === undefined || again ? null : (
        <UnverifiedMark ingredient={content.ingredients[use.ingredient]} className="ml-1" />
      )}
    </button>
  )
}

/** Plain words of a step, with each written duration as a button where a tap can start its timer. */
const Words = ({
  text,
  from,
  onDuration
}: {
  readonly text: string
  /** How many durations the step has before this text. */
  readonly from: number
  readonly onDuration: ((index: number) => void) | undefined
}) => {
  const { t } = useI18n()
  const duration = useDurationText()
  if (onDuration === undefined) return text
  const matches = findDurations(text)
  return (
    <>
      {matches.map((match, index) => (
        <Fragment key={match.start}>
          {text.slice(matches[index - 1]?.end ?? 0, match.start)}
          <button
            type="button"
            aria-label={t.kitchen.cooking.startTimer(duration(match.seconds))}
            className="-my-1 inline cursor-pointer py-1 text-accent underline decoration-2 underline-offset-4"
            onClick={() => {
              onDuration(from + index)
            }}
          >
            {text.slice(match.start, match.end)}
          </button>
        </Fragment>
      ))}
      {text.slice(matches.at(-1)?.end ?? 0)}
    </>
  )
}

/** Punctuation that closes what stands before it. */
const leadingMark = /^[,.;:!?)»…]+/u

/** A step's sentence, its amounts inside it, at the servings on screen. */
export const StepSentence = ({
  content,
  step,
  chosen,
  onDuration,
  className
}: {
  readonly content: RecipeContent
  readonly step: RecipeStep
  readonly chosen: Chosen
  readonly onDuration?: (index: number) => void
  readonly className?: string
}) => {
  const { t, locale } = useI18n()
  const parts = stepParts(step)
  const rest = unnamedUses(step)
  return (
    <>
      <p lang={content.locale} className={cx("max-w-[62ch] break-words text-text", className)}>
        {parts.map((part, index) => {
          if (part._tag === "Use") {
            const use = step.uses?.[part.use]
            const next = parts[index + 1]
            const again = parts.slice(0, index).some((other) => other._tag === "Use" && other.use === part.use)
            const written = next?._tag === "Text" ? (leadingMark.exec(next.text)?.[0] ?? "") : ""
            const mark =
              use?.amount === undefined || again ? written : afterAmount(formatAmount(t, locale, use.amount), written)
            return (
              // A button is a box of its own, so the mark after it is held on its line.
              <span key={index} className="whitespace-nowrap">
                {use === undefined ? (
                  part.words
                ) : (
                  <Named content={content} use={use} words={part.words} chosen={chosen} again={again} />
                )}
                {mark}
              </span>
            )
          }
          const before = parts
            .slice(0, index)
            .reduce((count, other) => count + (other._tag === "Text" ? findDurations(other.text).length : 0), 0)
          // The mark that went with the use before this text is not written twice.
          const text = parts[index - 1]?._tag === "Use" ? part.text.replace(leadingMark, "") : part.text
          return <Words key={index} text={text} from={before} onDuration={onDuration} />
        })}
      </p>
      {rest.length === 0 ? null : (
        // A step written before its sentence could name ingredients lists what goes in after it.
        <p className="max-w-[62ch] break-words text-text">
          {rest.map((use, index) => (
            <Fragment key={index}>
              {index === 0 ? null : " "}
              <span className="whitespace-nowrap">
                <Named
                  content={content}
                  use={use}
                  words={content.ingredients[use.ingredient]?.name ?? ""}
                  chosen={chosen}
                />
                {index === rest.length - 1 ? null : ","}
              </span>
            </Fragment>
          ))}
        </p>
      )}
    </>
  )
}

/** The oven temperature or the heat of the hob, in words. */
export const HeatLine = ({ step }: { readonly step: RecipeStep }) => {
  const { t } = useI18n()
  const words = t.kitchen.history
  return step.heat === undefined ? null : (
    <p className="text-footnote text-text-muted">
      {step.heat._tag === "Hob" ? words.hob[step.heat.level] : words.oven(step.heat.celsius)}
    </p>
  )
}

/** A quiet line under a step, behind the sign that says what kind it is. */
const StepNote = ({
  icon,
  label,
  text,
  lang
}: {
  readonly icon: IconGlyph
  readonly label: string
  readonly text: string | undefined
  readonly lang: string
}) =>
  text === undefined ? null : (
    <p className="flex items-start gap-2 text-callout text-text-muted">
      <Icon icon={icon} size={17} className="mt-0.5 shrink-0 text-accent" />
      <span>
        <span className="sr-only">{label} </span>
        <span lang={lang}>{text}</span>
      </span>
    </p>
  )

/** How to tell the step is done, and why it is done so, where the Recipe says. */
export const StepNotes = ({ step, lang }: { readonly step: RecipeStep; readonly lang: string }) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  return (
    <>
      <StepNote icon={Check} label={words.doneWhen} text={step.doneWhen} lang={lang} />
      <StepNote icon={Info} label={words.why} text={step.why} lang={lang} />
    </>
  )
}

/** A step's time, which starts its timer in place. */
const StepClock = ({
  timerKey,
  seconds,
  step,
  dish
}: {
  readonly timerKey: string
  readonly seconds: number
  readonly step: RecipeStep
  readonly dish: string
}) => {
  const timer = useRecipeTimer(timerKey, seconds, { cue: cueOf(step), dish })
  const labels = useTimerLabels()
  const length = useStepLength()
  return (
    <TimerRing
      compact
      value={timer.state}
      onValueChange={timer.change}
      labels={labels(seconds)}
      length={length(seconds)}
    />
  )
}

/** A step's number and title, with its timer at the end of the line. */
export const StepHeading = ({
  content,
  step,
  position,
  clock,
  className
}: {
  readonly content: RecipeContent
  readonly step: RecipeStep
  readonly position: number
  readonly clock?: ReactNode
  readonly className: string
}) => {
  const { t } = useI18n()
  const words = t.kitchen.cards
  return (
    <div className="flex items-baseline gap-3">
      <h3 className={cx("flex min-w-0 flex-1 items-baseline gap-3 break-words text-text", className)}>
        {step.title === undefined ? (
          <span className="text-accent">{words.stepNumber(position + 1)}</span>
        ) : (
          <>
            <span aria-hidden="true" className="min-w-4 shrink-0 tabular-nums text-accent">
              {position + 1}
            </span>
            <span className="sr-only">{words.stepNumber(position + 1)}. </span>
            <span lang={content.locale}>{step.title}</span>
          </>
        )}
      </h3>
      {clock}
    </div>
  )
}

const stepTimerKey = (timerKey: string, position: number): string => `${timerKey}:${String(position)}`

/**
 * The method of a Recipe, step by step. `timerKey` names the Recipe its timers belong to. A wide
 * enough column sets the steps in two, so no line of text grows long.
 */
export const MethodList = ({
  content,
  chosen,
  timerKey,
  writtenFor
}: {
  readonly content: RecipeContent
  readonly chosen: Chosen
  readonly timerKey: string
  /** The servings the steps' own words were written for, when another number is on screen. */
  readonly writtenFor: Option.Option<number>
}) => {
  const { t } = useI18n()
  return (
    <div className="@container flex flex-col gap-4">
      {Option.isSome(writtenFor) && stepsStateAmounts(content) ? (
        <p className="text-footnote text-text-muted">
          {t.kitchen.cards.amountsInText(t.kitchen.facts.servings(writtenFor.value))}
        </p>
      ) : null}
      <ol className="grid gap-9 @min-[68rem]:grid-cols-2 @min-[68rem]:gap-x-14">
        {content.steps.map((step, position) => (
          <li key={position} id={stepId(chosen.scope, position)} className="flex scroll-mt-24 flex-col gap-2">
            <StepHeading
              content={content}
              step={step}
              position={position}
              className="text-step"
              clock={Option.match(step.timerSeconds, {
                onNone: () => null,
                onSome: (seconds) => (
                  <StepClock
                    timerKey={stepTimerKey(timerKey, position)}
                    seconds={seconds}
                    step={step}
                    dish={content.title}
                  />
                )
              })}
            />
            <HeatLine step={step} />
            <StepSentence content={content} step={step} chosen={chosen} className="text-body" />
            <StepNotes step={step} lang={content.locale} />
          </li>
        ))}
      </ol>
    </div>
  )
}
