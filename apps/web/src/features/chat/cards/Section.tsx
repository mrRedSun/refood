import { ArrowRight, cx, Icon } from "@refood/ui"
import { Link, type LinkProps } from "@tanstack/react-router"
import { useId, useState, type ReactNode } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"

/** A text action at a card's edge: as tall as a finger, with no box around it. */
export const actionStyle =
  "inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 text-callout font-semibold text-accent dense:min-h-9"

/** The way from a card to the screen that holds the same thing. */
export const CardLink = ({ label, ...to }: LinkProps & { readonly label: string }) => (
  <Link {...to} className={actionStyle}>
    {label}
    <Icon icon={ArrowRight} size={16} />
  </Link>
)

/**
 * A card that is a list or a table: a heading, what it sums up to and where it leads, then its rows,
 * all on the reply's left edge with no box around them. It takes the whole width of the reply.
 */
export const CardSection = ({
  title,
  summary,
  action,
  className,
  children
}: {
  readonly title: string
  readonly summary?: string | undefined
  readonly action?: ReactNode
  readonly className?: string
  readonly children?: ReactNode
}) => {
  const id = useId()
  return (
    <section aria-labelledby={id} className={cx("@container col-span-full flex min-w-0 flex-col gap-1", className)}>
      <header className="flex min-w-0 items-center justify-between gap-3">
        <div className="min-w-0 py-1">
          <h3 id={id} className="text-headline break-words text-text">
            {title}
          </h3>
          {summary === undefined ? null : <p className="text-footnote text-text-muted tabular-nums">{summary}</p>}
        </div>
        {action}
      </header>
      {children}
    </section>
  )
}

/** A sentence standing where a card has nothing to list. */
export const Nothing = ({ text }: { readonly text: string }) => <p className="text-callout text-text-muted">{text}</p>

/** A long list shows its start, so it does not push the conversation away, until asked for the rest. */
export const useCapped = <A,>(items: readonly A[], cap: number) => {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  // Hiding one row behind a button would save nothing.
  const long = items.length > cap + 1
  return {
    shown: long && !open ? items.slice(0, cap) : items,
    toggle: long ? (
      <button
        type="button"
        aria-expanded={open}
        className={cx(actionStyle, "self-start")}
        onClick={() => {
          setOpen(!open)
        }}
      >
        {open ? t.chatCards.showFewer : t.chatCards.showAll(items.length)}
      </button>
    ) : null
  }
}
