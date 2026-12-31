import { cx, Icon, type IconGlyph } from "@refood/ui"
import { useId, type ReactNode } from "react"

/** The solid plane every chat card but the Recipe stands on, under its own heading. */
export const CardFrame = ({
  icon,
  title,
  action,
  wide = false,
  children
}: {
  readonly icon: IconGlyph
  readonly title: string
  readonly action?: ReactNode
  /** Takes both columns where cards stand side by side. */
  readonly wide?: boolean
  readonly children: ReactNode
}) => {
  const heading = useId()
  return (
    <section aria-labelledby={heading} className={cx("@container min-w-0 self-start", wide && "col-span-full")}>
      <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-4 shadow-card">
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
          <h3 id={heading} className="flex min-w-0 items-center gap-2 text-headline break-words text-text">
            <span className="shrink-0 text-text-muted">
              <Icon icon={icon} size={18} />
            </span>
            {title}
          </h3>
          {action}
        </div>
        {children}
      </div>
    </section>
  )
}
