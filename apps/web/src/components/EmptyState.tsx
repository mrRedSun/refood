import { Icon, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"

export interface EmptyStateProps {
  readonly icon: IconGlyph
  readonly title: string
  readonly hint: string
  /** The next step, such as a Try again button. */
  readonly action?: ReactNode
}

/** A screen or section with nothing to show yet: one quiet glyph, a line that says why, and what to do. */
export const EmptyState = ({ icon, title, hint, action }: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-2 px-8 py-20 text-center">
    <span className="mb-2 text-text-muted">
      <Icon icon={icon} size={28} />
    </span>
    <p className="text-headline text-text">{title}</p>
    <p className="max-w-xs text-callout text-text-muted">{hint}</p>
    {action === undefined ? null : <div className="mt-4">{action}</div>}
  </div>
)
