import type { MealSlot, RecipeContent } from "@refood/domain"
import { Button, Check, cx, Icon } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../i18n/I18n.tsx"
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

export const hasActions = (slot: MealSlot, progress: MealProgress): boolean =>
  finishable(slot, progress) || eatable(slot, progress)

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
