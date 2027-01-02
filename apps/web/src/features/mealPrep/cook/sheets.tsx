// What is one tap away while cooking a MealPrep: a timer's controls, every step, and the chef.
import { Button, Check, ChefHat, cx, formatClock, Icon, Pause, Play, SegmentedControl, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useChefDraft } from "../../chat/useChefDraft.ts"
import { askAboutPrep } from "../../cooking/api/ChefApi.ts"
import { AskChefSheet } from "../../cooking/views/AskChefSheet.tsx"
import { dayInSentence } from "../format.ts"
import { cueOf, sectionAt, type Cooking } from "../model/clocks.ts"
import { Foods } from "./StepParts.tsx"
import type { Cook } from "./useCook.ts"

const TimerControls = ({ cook, entry }: { readonly cook: Cook; readonly entry: Cooking }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const { leftMs, state, timer } = entry
  const paused = state._tag === "Paused"
  return (
    <div className="flex flex-col gap-5 pb-4">
      <div>
        <p role="timer" className="text-poster text-text tabular-nums">
          {formatClock(leftMs)}
        </p>
        <p className="mt-1 text-body text-text-muted">{paused ? words.paused : timer.where}</p>
      </div>
      {timer.atEnd === undefined ? null : <p className="text-body font-semibold text-text">{cueOf(timer)}</p>}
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
            {change < 0 ? words.less(-change) : words.plus(change)}
          </Button>
        ))}
        <Button
          size="lg"
          variant="secondary"
          icon={paused ? Play : Pause}
          onClick={() => {
            cook.toggle(entry)
          }}
        >
          {paused ? words.resumeTimer : words.pause}
        </Button>
        <Button
          size="lg"
          onClick={() => {
            cook.end(entry)
          }}
        >
          {words.ready}
        </Button>
      </div>
    </div>
  )
}

const TimerSheet = ({ cook }: { readonly cook: Cook }) => {
  const { t } = useI18n()
  const { sheet } = cook
  const entry = sheet._tag === "Timer" ? cook.cooking.find(({ step }) => step === sheet.step) : undefined
  return (
    <Sheet open={entry !== undefined} onClose={cook.close} title={entry?.timer.name ?? ""} closeLabel={t.close}>
      {entry === undefined ? null : <TimerControls cook={cook} entry={entry} />}
    </Sheet>
  )
}

/** Every step, to look ahead or back without losing one's place, and the way to put the food away early. */
const StepsSheet = ({ cook, onStore }: { readonly cook: Cook; readonly onStore: () => void }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const [tab, setTab] = useState<"steps" | "foods">("steps")
  const { steps } = cook.content
  return (
    <Sheet
      open={cook.sheet._tag === "Steps"}
      onClose={cook.close}
      title={cook.content.title}
      closeLabel={t.close}
      desktop="panel"
      footer={
        <Button size="lg" variant="secondary" fullWidth onClick={onStore}>
          {words.putAway}
        </Button>
      }
    >
      <SegmentedControl
        label={cook.content.title}
        value={tab}
        options={[
          { value: "steps", label: words.allSteps },
          { value: "foods", label: words.everything }
        ]}
        onChange={setTab}
      />
      <ol className="flex flex-col py-3">
        {steps.map((step, index) => {
          const done = cook.isDone(index)
          const current = index === cook.atHand && !cook.cooked
          return (
            <li key={index}>
              {Option.match(sectionAt(steps, index), {
                onNone: () => null,
                onSome: (section) => (
                  <h3 className="pt-4 pb-1 text-footnote font-semibold text-text-muted">{section}</h3>
                )
              })}
              <button
                type="button"
                aria-current={current ? "step" : undefined}
                onClick={() => {
                  cook.look(index)
                }}
                className={cx(
                  "flex min-h-13 w-full cursor-pointer items-baseline gap-3 py-2.5 text-left text-body",
                  current ? "font-bold text-text" : done ? "text-text-muted" : "text-text"
                )}
              >
                <span className="w-6 shrink-0 text-right text-accent tabular-nums">{index + 1}</span>
                <span className="min-w-0 flex-1">{step.title}</span>
                {done ? (
                  <Icon icon={Check} size={18} className="self-center text-accent" />
                ) : (
                  <span className="text-callout font-normal whitespace-nowrap text-text-muted tabular-nums">
                    {words.minutes(step.minutes)}
                  </span>
                )}
              </button>
              {tab === "foods" && (step.uses ?? []).length > 0 ? (
                <div className="pb-4 pl-9">
                  <Foods
                    step={step}
                    steps={steps}
                    stepIndex={index}
                    dishes={cook.dishes}
                    distance="near"
                    onLookStep={cook.look}
                  />
                </div>
              ) : null}
            </li>
          )
        })}
      </ol>
    </Sheet>
  )
}

const ChefSheet = ({ cook }: { readonly cook: Cook }) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const draft = useChefDraft()
  const { cookOn, id, revisionId } = cook.view.mealPrep
  return (
    <AskChefSheet
      open={cook.sheet._tag === "Chef"}
      onClose={cook.close}
      intro={words.chefIntro(cook.index + 1)}
      gone={words.chefGone}
      asks={words.asks}
      ask={(question, onText) =>
        askAboutPrep({ mealPrepId: id, revisionId, step: cook.index, locale, question }, onText)
      }
    >
      <Button
        variant="ghost"
        size="lg"
        icon={ChefHat}
        className="self-start"
        onClick={() => {
          draft(words.changeDraft(cook.content.title, dayInSentence(locale, cookOn)))
        }}
      >
        {words.changeWithChef}
      </Button>
    </AskChefSheet>
  )
}

export const CookSheets = ({ cook, onStore }: { readonly cook: Cook; readonly onStore: () => void }) => (
  <>
    <TimerSheet cook={cook} />
    <StepsSheet cook={cook} onStore={onStore} />
    <ChefSheet cook={cook} />
  </>
)
