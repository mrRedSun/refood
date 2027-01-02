import { addDays, type MealSlot, type RecipeContent } from "@refood/domain"
import { Button, Check, CookingPot, cx, Icon } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { Option } from "effect"
import { useI18n } from "../../i18n/I18n.tsx"
import { dayInSentence } from "../mealPrep/format.ts"
import { mealPrepPath } from "../mealPrep/paths.ts"
import { useToday } from "../mealPrep/useToday.ts"
import type { Dictionary } from "../../i18n/dictionary.ts"
import { todoOf, type Thaw, type Todo } from "./progress.ts"
import { StateMark } from "./StateMark.tsx"
import type { MealProgress } from "./useMealProgress.ts"
import { useOpenFinish } from "./useOpenFinish.ts"
import type { WeekEditor } from "./useWeekEditor.ts"

export const todoText = (t: Dictionary, todo: Todo): string => {
  switch (todo._tag) {
    case "Cook":
      return t.plan.toCook(Option.getOrUndefined(todo.minutes))
    case "Finish":
      return t.plan.toFinish(Option.getOrUndefined(todo.minutes))
    case "Reheat":
      return t.plan.toReheat(Option.getOrUndefined(todo.note))
  }
}

export const thawText = (t: Dictionary, thaw: Thaw): string => {
  switch (thaw._tag) {
    case "Now":
      return t.plan.thawNow
    case "Today":
      return t.plan.thawToday
    case "On":
      return t.plan.thawOn(thaw.day)
  }
}

/** Whether a card has anything to say under a dish's name. */
export const hasStatus = (slot: MealSlot, { showState, thaw }: MealProgress): boolean =>
  slot.eaten || showState || Option.isSome(thaw)

/** Eaten, or how far the meal is and what is left to do, and when to take it out of the freezer. */
export const MealStatus = ({
  id,
  slot,
  content,
  progress,
  column = false,
  className
}: {
  readonly id: string
  readonly slot: MealSlot
  readonly content: Option.Option<RecipeContent>
  readonly progress: MealProgress
  /** In a column of the week board: read from a desk, and narrow enough to need more lines. */
  readonly column?: boolean
  readonly className?: string
}) => {
  const { t } = useI18n()
  if (!hasStatus(slot, progress)) return null
  return (
    <span id={id} className={cx("flex flex-col gap-0.5", column ? "text-callout" : "text-footnote", className)}>
      {slot.eaten ? (
        <span className="flex items-center gap-1.5 font-semibold text-accent">
          <Icon icon={Check} size={16} />
          {t.plan.eaten}
        </span>
      ) : progress.showState ? (
        // A board column has no room to indent: what is left takes the full width, under the state.
        <span className={cx("flex items-start gap-x-1.5", column && "flex-wrap")}>
          <span className="pt-px">
            <StateMark state={slot.state._tag} />
          </span>
          <span className={column ? "contents" : "min-w-0"}>
            <span className="block font-semibold text-text">{t.plan.states[slot.state._tag]}</span>
            <span className={cx("text-text-muted", column ? "line-clamp-4 w-full" : "line-clamp-2")}>
              {todoText(t, todoOf(slot, content))}
            </span>
          </span>
        </span>
      ) : null}
      {Option.match(progress.thaw, {
        onNone: () => null,
        onSome: (thaw) => <span className="text-text-muted">{thawText(t, thaw)}</span>
      })}
    </span>
  )
}

/** A meal is finished from its card while it is prepped, uneaten and not yet past. */
const finishable = (slot: MealSlot, { standing }: MealProgress): boolean =>
  slot.state._tag === "Prepped" && !slot.eaten && standing !== "past" && Option.isSome(slot.recipeId)

/** Only today asks whether a meal was eaten, so no past one nags. */
const eatable = (slot: MealSlot, { standing }: MealProgress): boolean =>
  standing === "today" && !slot.eaten && Option.isSome(slot.recipeId)

/** A meal still to eat that a meal prep makes ahead names it, and leads there. */
const madeAhead = (slot: MealSlot, { madeAhead: maker }: MealProgress) => (slot.eaten ? Option.none() : maker)

export const hasActions = (slot: MealSlot, progress: MealProgress): boolean =>
  finishable(slot, progress) || eatable(slot, progress)

export const hasMadeAhead = (slot: MealSlot, progress: MealProgress): boolean =>
  Option.isSome(madeAhead(slot, progress))

/** "Made ahead today, part 1": the meal prep that makes a meal, as a link to it. */
export const MadeAhead = ({
  slot,
  progress,
  className
}: {
  readonly slot: MealSlot
  readonly progress: MealProgress
  readonly className?: string
}) => {
  const { t, locale } = useI18n()
  const today = useToday()
  return Option.match(madeAhead(slot, progress), {
    onNone: () => null,
    onSome: ({ mealPrepId, cookOn, part }) => (
      <Link
        to={mealPrepPath}
        params={{ mealPrepId }}
        // A line of text that a finger still finds: the touch area reaches above and below it.
        className={cx(
          "relative flex items-start gap-1.5 text-footnote text-text-muted underline-offset-2 after:absolute after:inset-x-0 after:-inset-y-3 hover:underline",
          className
        )}
      >
        <Icon icon={CookingPot} size={14} className="mt-0.5 shrink-0" />
        <span className="min-w-0">
          {t.mealPrep.madeAhead(
            cookOn === today
              ? "today"
              : cookOn === addDays(today, 1)
                ? "tomorrow"
                : { day: dayInSentence(locale, cookOn) },
            part
          )}
        </span>
      </Link>
    )
  })
}

/** The one-tap actions of a dish: finishing a prepped meal, and saying it was eaten. */
export const MealActions = ({
  slot,
  name,
  progress,
  editor,
  className
}: {
  readonly slot: MealSlot
  readonly name: string
  readonly progress: MealProgress
  readonly editor: WeekEditor
  readonly className?: string
}) => {
  const { t } = useI18n()
  const { open: openFinish } = useOpenFinish()
  if (!hasActions(slot, progress)) return null
  return (
    <div className={cx("flex gap-2", className)}>
      {finishable(slot, progress) ? (
        <Button
          aria-label={t.plan.finishDish(name)}
          onClick={() => {
            openFinish(slot.id)
          }}
        >
          {t.plan.finish}
        </Button>
      ) : null}
      {eatable(slot, progress) ? (
        <Button
          variant="secondary"
          icon={Check}
          aria-label={t.plan.markEaten(name)}
          disabled={editor.saving}
          onClick={() => {
            editor.mark(slot, { eaten: true }, t.plan.markedEaten)
          }}
        >
          {t.plan.eaten}
        </Button>
      ) : null}
    </div>
  )
}
