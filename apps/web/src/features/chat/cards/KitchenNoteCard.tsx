import type { ToolCard } from "@refood/domain"
import { cx } from "@refood/ui"
import { Link } from "@tanstack/react-router"
import { kitchenNotesPath } from "../../../app/tabs.ts"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { actionStyle, CardSection, Nothing } from "./Section.tsx"

type Card = Extract<ToolCard, { readonly _tag: "KitchenNote" }>

/** A note past this is folded, so that it does not push the conversation away. */
const long = 320

/** The KitchenNote in the words it was kept in, with the way to all of them on their page. */
export const KitchenNoteCard = ({ card }: { readonly card: Card }) => {
  const { t } = useI18n()
  const words = t.chatCards.note
  const [open, setOpen] = useState(false)
  const text = card.text.trim()
  const folds = text.length > long
  return (
    <CardSection title={words.title} className="max-w-[68ch]">
      {text === "" ? (
        <Nothing text={words.empty} />
      ) : (
        <p className={cx("text-section break-words whitespace-pre-line text-text", folds && !open && "line-clamp-4")}>
          {text}
        </p>
      )}
      {folds ? (
        <button
          type="button"
          aria-expanded={open}
          className={cx(actionStyle, "self-start")}
          onClick={() => {
            setOpen(!open)
          }}
        >
          {open ? t.chatCards.showFewer : words.whole}
        </button>
      ) : null}
      <Link to={kitchenNotesPath} className={cx(actionStyle, "self-start")}>
        {words.all}
      </Link>
    </CardSection>
  )
}
