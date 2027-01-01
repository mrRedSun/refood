import { cx } from "@refood/ui"
import type { ReactNode } from "react"

export interface ToolbarProps {
  /** The screen's heading. */
  readonly title?: string
  /** A title that is someone's words: it takes the room left and is cut short, not the actions. */
  readonly longTitle?: boolean
  /** A control before the title, such as a way back. */
  readonly leading?: ReactNode
  /** Search, filters and actions. They wrap onto a second line rather than shrink. */
  readonly children?: ReactNode
}

/** The row at the top of a desktop screen: its title and everything that acts on the whole screen. */
export const Toolbar = ({ title, longTitle = false, leading, children }: ToolbarProps) => (
  <header className="glass sticky top-0 z-20 flex min-h-14 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border-glass px-5 py-2">
    {leading}
    {title === undefined ? null : (
      <h1 title={title} className={cx("mr-2 min-w-0 truncate text-title text-text", longTitle && "flex-[1_1_8rem]")}>
        {title}
      </h1>
    )}
    {children}
  </header>
)

export interface DesktopScreenProps {
  readonly toolbar: ReactNode
  readonly children: ReactNode
  /**
   * `flow`: one page that scrolls, passing behind the glass toolbar. `panes`: the content fills the
   * room under the toolbar, and its columns scroll by themselves.
   */
  readonly body?: "flow" | "panes"
}

/** A desktop screen: the toolbar stays, and what is below it fills the window and scrolls. */
export const DesktopScreen = ({ toolbar, children, body = "panes" }: DesktopScreenProps) =>
  body === "flow" ? (
    // The scroll padding keeps a focused control out from under the toolbar and a docked composer.
    <div className="flex h-full min-h-0 scroll-pt-20 flex-col overflow-y-auto has-[[data-dock]]:scroll-pb-32 has-[[data-dock]:focus-within]:scroll-py-0">
      {toolbar}
      <div className="flex flex-1 shrink-0 flex-col">{children}</div>
    </div>
  ) : (
    <div className="flex h-full min-h-0 flex-col">
      {toolbar}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </div>
  )
