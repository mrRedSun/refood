import { NotebookPen } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { CardFrame } from "./CardFrame.tsx"

/** A KitchenNote the chef wrote down on the Member's word. */
export const NoteCard = ({ text }: { readonly text: string }) => {
  const { t } = useI18n()
  return (
    <CardFrame icon={NotebookPen} title={t.kitchen.cards.noteTitle}>
      <p className="text-callout break-words whitespace-pre-line text-text">{text}</p>
    </CardFrame>
  )
}
