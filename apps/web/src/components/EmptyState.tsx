import { Icon, type IconGlyph } from "@refood/ui"
import type { ReactNode } from "react"

export interface EmptyStateProps {
  readonly icon: IconGlyph
  readonly title: string
  readonly hint: string
  /** The next step, such as a Try again button. */
  readonly action?: ReactNode
}

/**
 * A screen or section with nothing to show yet: one quiet glyph, a line that says why, and what to
 * do. In a wide window it centres in the space it is given and sets its glyph on a tile.
 */
export const EmptyState = ({ icon, title, hint, action }: EmptyStateProps) => (
  <div className="flex flex-col items-center gap-2 px-8 py-20 text-center dense:m-auto dense:py-12">
    <span className="mb-2 text-text-muted dense:flex dense:size-16 dense:items-center dense:justify-center dense:rounded-xl dense:bg-surface-muted">
      <Icon icon={icon} size={28} />
    </span>
    <p className="text-headline text-text">{title}</p>
    <p className="max-w-xs text-callout text-text-muted dense:max-w-md">{hint}</p>
    {action === undefined ? null : <div className="mt-4">{action}</div>}
  </div>
)
