import {
  type ChatCardId,
  type DraftEntry,
  takenMeals,
  type TakenMeals,
  type ToolCard,
  type WeekView
} from "@refood/domain"
import { Button, CheckMark, cx, Icon, Undo2 } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useId, useState } from "react"
import { useRemote } from "../../../api/useRemote.ts"
import { withApi } from "../../../api/WebApi.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { dayName, shortDayName, weekRange } from "../../plan/format.ts"
import { EatersBadge, PeopleProvider } from "../../plan/people.tsx"
import { useChatSession, type WeekApplyOutcome } from "../ChatSession.tsx"
import { dishName, draftDays } from "../model/weekDraft.ts"
import { latestWeekDraft, type Recorded } from "../model/turn.ts"
import { actionStyle, CardLink, CardSection, Nothing } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "WeekDraft" }>

/** A dish of the week: the Recipe or suggestion it opens, or the text the chef gave it. */
const DishName = ({ entry, threadId }: { readonly entry: DraftEntry; readonly threadId: string | undefined }) => {
  const name = dishName(entry)
  const style = "min-w-0 text-callout break-words dense:text-footnote"
  switch (entry.dish._tag) {
    case "Saved":
      return (
        <Link
          to="/recipes/$recipeId"
          params={{ recipeId: entry.dish.recipeId }}
          className={cx(style, "font-medium text-text underline-offset-2 hover:underline")}
        >
          {name}
        </Link>
      )
    case "Suggested":
      return threadId === undefined ? (
        <span className={cx(style, "font-medium text-text")}>{name}</span>
      ) : (
        <Link
          to="/chat/suggestions/$threadId/$cardId"
          params={{ threadId, cardId: entry.dish.cardId }}
          className={cx(style, "font-medium text-text underline-offset-2 hover:underline")}
        >
          {name}
        </Link>
      )
    case "Note":
      return <span className={cx(style, "text-text-muted italic")}>{name}</span>
  }
}

/** One dish, with the switch that keeps it in the week. A short text has nothing to plan. */
const DishRow = ({
  entry,
  included,
  onChange,
  disabled,
  threadId
}: {
  readonly entry: DraftEntry
  readonly included: boolean
  readonly onChange: (included: boolean) => void
  readonly disabled: boolean
  readonly threadId: string | undefined
}) => {
  const { t } = useI18n()
  const id = useId()
  const note = entry.dish._tag === "Note"
  return (
    <li className="flex min-h-11 items-center gap-2.5 dense:min-h-9">
      {note ? (
        <span aria-hidden="true" className="size-6 shrink-0 dense:size-5" />
      ) : (
        <label
          htmlFor={id}
          className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center -m-2.5 dense:size-9 dense:-m-2"
        >
          <input
            id={id}
            type="checkbox"
            className="peer sr-only"
            checked={included}
            disabled={disabled}
            aria-label={t.chatCards.weekDraft.include(dishName(entry))}
            onChange={(event) => {
              onChange(event.target.checked)
            }}
          />
          <CheckMark checked={included} />
        </label>
      )}
      <span className={cx("flex min-w-0 flex-1 items-center gap-2", !included && "opacity-50")}>
        <DishName entry={entry} threadId={threadId} />
        <EatersBadge eaters={entry.eatenBy} />
      </span>
    </li>
  )
}

/** After the tap: what was written, and the Undo of it. */
const Written = ({
  turnKey,
  card,
  write
}: {
  readonly turnKey: number
  readonly card: Card
  readonly write: Recorded | undefined
}) => {
  const { t } = useI18n()
  const { undo } = useChatSession()
  const applied = Option.getOrUndefined(card.applied)
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="status" className="text-callout text-text">
        {applied === undefined ? null : t.chatCards.weekDraft.applied(applied.saved, applied.planned)}
      </p>
      <div className="flex flex-wrap items-center gap-x-4">
        <CardLink to="/plan" search={{ week: card.draft.weekStart }} label={t.chatCards.weekDraft.openPlan} />
        {write === undefined ? null : (
          <button
            type="button"
            className={cx(actionStyle, "aria-disabled:opacity-40")}
            aria-disabled={write.undo._tag === "Pending"}
            onClick={() => {
              if (write.undo._tag !== "Pending") undo(turnKey, write.checkpointId)
            }}
          >
            <Icon icon={Undo2} size={16} />
            {t.undo.action}
          </button>
        )}
      </div>
      {write?.undo._tag === "Failed" ? (
        <p role="alert" className="text-footnote text-danger">
          {t.undo.failed[write.undo.reason]}
        </p>
      ) : null}
    </div>
  )
}

const outcomeText = (
  outcome: Exclude<WeekApplyOutcome, "applied">,
  words: ReturnType<typeof useI18n>["t"]["chatCards"]["weekDraft"]
): string => words[outcome]

/**
 * A week the chef put together. The Member leaves out what they don't want and takes the rest over
 * with one tap, which saves the suggestions and fills the plan. Meals that already hold a dish are
 * named first, to keep or replace.
 */
export const WeekDraftCard = ({
  turnKey,
  cardId,
  card,
  write,
  writing
}: {
  readonly turnKey: number
  readonly cardId: ChatCardId
  readonly card: Card
  readonly write: Recorded | undefined
  readonly writing: boolean
}) => {
  const { t, locale } = useI18n()
  const words = t.chatCards.weekDraft
  const { conversation, threadId, applyWeekDraft } = useChatSession()
  const { weekStart } = card.draft
  const undone = write?.undo._tag === "Undone"
  const standing = Option.isSome(card.applied) && !undone
  const replaced = !Option.contains(latestWeekDraft(conversation), cardId)
  const [leftOut, setLeftOut] = useState<ReadonlySet<number>>(new Set())
  const [taken, setTaken] = useState<TakenMeals>("keep")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Exclude<WeekApplyOutcome, "applied"> | undefined>(undefined)
  const { state: week } = useRemote(withApi((api) => api.week(weekStart)))
  const view: WeekView | undefined = week._tag === "Ready" ? week.value : undefined

  const days = draftDays(card.draft)
  const occupied =
    view === undefined
      ? []
      : takenMeals(
          card.draft,
          view.slots.map(({ slot }) => slot),
          leftOut
        )
  const planned = card.draft.entries.filter((entry, index) => entry.dish._tag !== "Note" && !leftOut.has(index))
  const waits = !standing && !replaced

  const body = (
    <ol className="flex flex-col gap-3 @2xl:grid @2xl:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] @2xl:gap-4">
      {days.map(({ day, meals }) => (
        <li
          key={day}
          className="flex min-w-0 flex-col gap-1 border-t border-border pt-2 first:border-0 first:pt-0 @2xl:border-0 @2xl:pt-0"
        >
          <h4 className="text-footnote font-semibold text-text-muted">
            <span className="@2xl:hidden">{dayName(locale, weekStart, day)}</span>
            <span className="hidden @2xl:inline">{shortDayName(locale, weekStart, day)}</span>
          </h4>
          {meals.map(({ meal, dishes }) => (
            <div key={meal} className="flex flex-col">
              <span className="text-caption text-text-muted">{t.plan.meals[meal]}</span>
              <ul className="flex flex-col">
                {dishes.map(({ index, entry }) => (
                  <DishRow
                    key={index}
                    entry={entry}
                    threadId={threadId}
                    included={!leftOut.has(index)}
                    disabled={!waits || busy || writing}
                    onChange={(included) => {
                      setLeftOut((current) => {
                        const next = new Set(current)
                        if (included) next.delete(index)
                        else next.add(index)
                        return next
                      })
                    }}
                  />
                ))}
              </ul>
            </div>
          ))}
        </li>
      ))}
    </ol>
  )

  const apply = () => {
    setBusy(true)
    setProblem(undefined)
    void applyWeekDraft(turnKey, cardId, { leftOut: [...leftOut].sort((a, b) => a - b), taken }).then((outcome) => {
      setBusy(false)
      if (outcome !== "applied") setProblem(outcome)
    })
  }

  const actions = (): React.ReactNode => {
    if (standing) return <Written turnKey={turnKey} card={card} write={write} />
    if (replaced) return <Nothing text={words.superseded} />
    return (
      <div className="flex flex-col items-start gap-3">
        {occupied.length === 0 ? null : (
          <div className="flex flex-col gap-2">
            <p className="text-callout text-text">
              {words.taken(
                occupied
                  .map(({ day, meal }) => words.mealOf(shortDayName(locale, weekStart, day), t.plan.meals[meal]))
                  .join("; ")
              )}
            </p>
            <div role="radiogroup" className="flex flex-wrap gap-2">
              {(["keep", "replace"] as const).map((choice) => (
                <Button
                  key={choice}
                  variant={taken === choice ? "primary" : "secondary"}
                  role="radio"
                  aria-checked={taken === choice}
                  disabled={busy}
                  onClick={() => {
                    setTaken(choice)
                  }}
                >
                  {words[choice]}
                </Button>
              ))}
            </div>
          </div>
        )}
        {planned.length === 0 ? <Nothing text={words.nothingLeft} /> : null}
        <Button disabled={busy || writing || planned.length === 0} aria-busy={busy} onClick={apply}>
          {busy ? words.applying : words.apply}
        </Button>
        {problem === undefined ? null : (
          <p role="alert" className="text-footnote text-danger">
            {outcomeText(problem, words)}
          </p>
        )}
      </div>
    )
  }

  return (
    <CardSection title={words.title} summary={weekRange(locale, weekStart)} className="max-w-[64rem] @container">
      <PeopleProvider people={view?.people ?? []}>{body}</PeopleProvider>
      {actions()}
    </CardSection>
  )
}
