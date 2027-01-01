import { motion } from "motion/react"
import { useEffect, useRef, type ReactNode } from "react"
import { cx } from "../cx.ts"
import { ChevronRight, Icon, Minus, PenLine, Plus, Undo2, type IconGlyph } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { Button } from "./Button.tsx"
import { Markdown } from "./Markdown.tsx"

const Enter = ({ children, className }: { readonly children: ReactNode; readonly className?: string }) => {
  const { reduced, transition } = useSpring("gentle")
  return (
    <motion.div
      className={className}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
      transition={transition}
    >
      {children}
    </motion.div>
  )
}

export interface UserMessageProps {
  readonly text: string
  /** Shown above the words. A message of photos alone has no bubble. */
  readonly photos?: ReactNode
}

/** What the Member wrote, in a bubble at the end of the line. */
export const UserMessage = ({ text, photos }: UserMessageProps) => (
  <Enter className="flex flex-col items-end gap-1.5">
    {photos}
    {text === "" ? null : (
      <p className="max-w-[85%] whitespace-pre-wrap rounded-tall rounded-br-sm bg-primary px-4 py-2.5 text-body text-on-primary">
        {text}
      </p>
    )}
  </Enter>
)

export interface AssistantMessageProps {
  readonly text: string
  /** While true the text is still arriving: a caret shows and the region reports itself busy. */
  readonly streaming?: boolean
  readonly children?: ReactNode
}

const Caret = () => (
  <span
    aria-hidden="true"
    data-caret=""
    className="ml-0.5 mt-[0.2em] inline-block h-[1.1em] w-0.5 animate-caret bg-text align-top"
  />
)

/** The agent's reply: formatted text on the page, no bubble, announced as it streams. */
export const AssistantMessage = ({ text, streaming = false, children }: AssistantMessageProps) => (
  <Enter className="flex flex-col gap-3">
    <div aria-live="polite" aria-busy={streaming} className="max-w-[72ch] text-body text-text">
      <Markdown text={text} streaming={streaming} trailing={streaming && text !== "" ? <Caret /> : undefined} />
    </div>
    {children}
  </Enter>
)

export interface RecipeMessageCardProps {
  readonly title: string
  /** Short facts such as time and servings, already formatted for the locale. */
  readonly details: readonly string[]
  readonly icon: IconGlyph
  readonly onOpen: () => void
}

/** A Recipe the agent points to, opened with one tap. */
export const RecipeMessageCard = ({ title, details, icon, onOpen }: RecipeMessageCardProps) => (
  <button
    type="button"
    onClick={onOpen}
    className="flex min-h-16 w-full items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left shadow-card transition-colors duration-150 hover:bg-surface-muted active:bg-surface-pressed"
  >
    <span className="flex size-12 shrink-0 items-center justify-center rounded-md bg-surface-muted text-text">
      <Icon icon={icon} size={22} />
    </span>
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate text-headline text-text">{title}</span>
      <span className="truncate text-footnote text-text-muted">{details.join(" · ")}</span>
    </span>
    <span className="text-text-muted">
      <Icon icon={ChevronRight} size={18} />
    </span>
  </button>
)

export type ChangeKind = "added" | "removed" | "changed"

export interface Change {
  readonly kind: ChangeKind
  readonly text: string
}

export interface ChangesAppliedCardProps {
  /** e.g. "Changed «Сирники»". */
  readonly title: string
  readonly changes: readonly Change[]
  /** Translated names for the three kinds of change, read before each line. */
  readonly kindLabels: Readonly<Record<ChangeKind, string>>
  readonly undoLabel: string
  /**
   * Called once per press. Further presses are ignored until `pending` turns false again, so a double
   * tap sends one undo; without `pending`, the card waits for `undone`.
   */
  readonly onUndo: () => void
  /** True while the undo is on its way: the button reads as busy and ignores presses. */
  readonly pending?: boolean
  /** Once undone, the card says so in place of the button. */
  readonly undone?: boolean
  readonly undoneLabel: string
}

const changeIcon: Readonly<Record<ChangeKind, IconGlyph>> = { added: Plus, removed: Minus, changed: PenLine }
const changeTone: Readonly<Record<ChangeKind, string>> = {
  added: "text-success",
  removed: "text-danger",
  changed: "text-text-muted"
}

/** What one agent turn changed, applied already, with Undo for the whole turn. */
export const ChangesAppliedCard = ({
  title,
  changes,
  kindLabels,
  undoLabel,
  onUndo,
  pending = false,
  undone = false,
  undoneLabel
}: ChangesAppliedCardProps) => {
  // Set on the press itself, before any re-render, so a second tap in the same frame is ignored too.
  const sent = useRef(false)
  useEffect(() => {
    if (!pending) sent.current = false
  }, [pending])

  return (
    <section className="rounded-lg border border-border bg-surface shadow-card">
      <header className="flex items-center gap-2 border-b border-border py-1 pl-4 pr-1">
        <h3 className={cx("flex-1 text-callout font-semibold text-text", undone && "text-text-muted line-through")}>
          {title}
        </h3>
        {undone ? (
          <span className="flex min-h-11 items-center px-3 text-footnote text-text-muted">{undoneLabel}</span>
        ) : (
          <Button
            variant="ghost"
            icon={Undo2}
            aria-disabled={pending}
            aria-busy={pending}
            className={cx(pending && "opacity-40")}
            onClick={() => {
              if (pending || sent.current) return
              sent.current = true
              onUndo()
            }}
          >
            {undoLabel}
          </Button>
        )}
      </header>
      <ul className="flex flex-col gap-2 px-4 py-3">
        {changes.map((change, index) => (
          <li key={`${change.kind}-${String(index)}`} className="flex items-start gap-2.5 text-callout text-text">
            <span className={cx("mt-0.5 flex", changeTone[change.kind])}>
              <Icon icon={changeIcon[change.kind]} size={16} />
            </span>
            <span className="sr-only">{kindLabels[change.kind]}: </span>
            <span className={cx(change.kind === "removed" && "text-text-muted line-through")}>{change.text}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
