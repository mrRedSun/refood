import type { ReactNode } from "react"

export interface ToolbarProps {
  /** The screen's heading. */
  readonly title?: string
  /** A control before the title, such as a way back. */
  readonly leading?: ReactNode
  /** Search, filters and actions. They wrap onto a second line rather than shrink. */
  readonly children?: ReactNode
}

/** The row at the top of a desktop screen: its title and everything that acts on the whole screen. */
export const Toolbar = ({ title, leading, children }: ToolbarProps) => (
  <header className="flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-5 py-2">
    {leading}
    {title === undefined ? null : <h1 className="mr-2 min-w-0 truncate text-title text-text">{title}</h1>}
    {children}
  </header>
)

/** A desktop screen: the toolbar stays, and what is below it fills the window and scrolls by itself. */
export const DesktopScreen = ({ toolbar, children }: { readonly toolbar: ReactNode; readonly children: ReactNode }) => (
  <div className="flex h-full min-h-0 flex-col">
    {toolbar}
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
  </div>
)
