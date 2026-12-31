import type { ReactNode } from "react"
import { cx } from "../cx.ts"

export interface TopBarProps {
  /** Left out when the screen below carries its own heading. */
  readonly title?: string
  /** A control at the start, such as a back button. */
  readonly leading?: ReactNode
  /** Controls at the end. */
  readonly trailing?: ReactNode
  /** A large, left-aligned title for a tab's root screen; otherwise the title is centred. */
  readonly large?: boolean
  readonly className?: string
}

/** The bar at the top of a screen. Its title is the screen's heading. */
export const TopBar = ({ title, leading, trailing, large = false, className }: TopBarProps) => (
  <header
    className={cx("glass sticky top-0 z-20 border-b border-border-glass pt-[env(safe-area-inset-top)]", className)}
  >
    <div className="mx-auto flex min-h-14 max-w-lg items-center gap-1 px-2">
      {/* A large title starts at the page's edge unless a control sits before it. */}
      {large && leading === undefined ? null : <div className="flex min-w-11 items-center">{leading}</div>}
      {title === undefined ? (
        <div className="flex-1" />
      ) : large ? (
        <h1 className="flex-1 truncate px-2 text-title text-text">{title}</h1>
      ) : (
        <h1 className="flex-1 truncate text-center text-headline text-text">{title}</h1>
      )}
      <div className="flex min-w-11 items-center justify-end gap-1">{trailing}</div>
    </div>
  </header>
)
