import type { ReactNode } from "react"
import { cx } from "../cx.ts"
import { ChevronRight, Icon, type IconGlyph } from "../icons.tsx"

export interface ListRowProps {
  readonly title: string
  readonly description?: string
  readonly icon?: IconGlyph
  /** Something other than an icon at the start, such as an Avatar. Wins over `icon`. */
  readonly leading?: ReactNode
  /** A value or a control at the end of the row, such as a Toggle. */
  readonly trailing?: ReactNode
  /** Makes the whole row a button, and shows a chevron unless `trailing` is given. */
  readonly onPress?: () => void
  readonly className?: string
}

/** One row of a grouped list. Rows separate with hairlines, never with nested cards. */
export const ListRow = ({ title, description, icon, leading, trailing, onPress, className }: ListRowProps) => {
  const content = (
    <>
      {leading ??
        (icon === undefined ? null : (
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-muted text-text">
            <Icon icon={icon} size={18} />
          </span>
        ))}
      <span className="flex min-w-0 flex-1 flex-col text-left">
        <span className="text-body text-text dense:text-callout">{title}</span>
        {description === undefined ? null : <span className="text-footnote text-text-muted">{description}</span>}
      </span>
      {trailing ??
        (onPress === undefined ? null : (
          <span className="text-text-muted">
            <Icon icon={ChevronRight} size={18} />
          </span>
        ))}
    </>
  )
  const base = cx("flex min-h-14 w-full items-center gap-3 px-4 py-2 dense:min-h-11 dense:py-1.5", className)
  return onPress === undefined ? (
    <div className={base}>{content}</div>
  ) : (
    <button
      type="button"
      onClick={onPress}
      className={cx(
        base,
        "cursor-pointer transition-colors duration-150 hover:bg-surface-muted active:bg-surface-pressed"
      )}
    >
      {content}
    </button>
  )
}

export interface ListGroupProps {
  /** A heading shown above the group. */
  readonly heading?: string
  readonly children: ReactNode
  readonly className?: string
}

/** Rows on one surface, with hairlines between them. */
export const ListGroup = ({ heading, children, className }: ListGroupProps) => (
  <section className={cx("flex flex-col gap-2", className)}>
    {heading === undefined ? null : <h2 className="px-4 text-footnote font-medium text-text-muted">{heading}</h2>}
    <div className="divide-y divide-border overflow-hidden rounded-tall border border-border bg-surface shadow-card">
      {children}
    </div>
  </section>
)
