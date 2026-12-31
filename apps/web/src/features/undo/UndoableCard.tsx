import { ChangesAppliedCard, type Change } from "@refood/ui"
import { Option } from "effect"
import { useI18n } from "../../i18n/I18n.tsx"
import type { UndoState } from "./undo.ts"

export interface UndoableCardProps {
  readonly title: string
  readonly changes: readonly Change[]
  readonly state: UndoState
  readonly onUndo: () => void
}

/** What was changed, with one Undo, and why it could not be undone when it could not. */
export const UndoableCard = ({ title, changes, state, onUndo }: UndoableCardProps) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2">
      <ChangesAppliedCard
        title={title}
        changes={changes}
        kindLabels={t.chat.kinds}
        undoLabel={t.undo.action}
        undoneLabel={t.undo.done}
        pending={state._tag === "Pending"}
        undone={state._tag === "Undone"}
        onUndo={onUndo}
      />
      {state._tag === "Failed" ? (
        <p role="alert" className="px-1 text-footnote text-danger">
          {t.undo.failed[state.reason]}
        </p>
      ) : null}
      {state._tag === "Undone" && Option.isSome(state.cart) ? (
        <p role="status" className="px-1 text-footnote text-text-muted">
          {t.undo.cart[state.cart.value]}
        </p>
      ) : null}
    </div>
  )
}
