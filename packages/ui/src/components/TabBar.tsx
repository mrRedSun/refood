import { motion } from "motion/react"
import { useId } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"
import { LiquidPanel } from "./LiquidPanel.tsx"

export interface TabBarItem<Id extends string> {
  readonly id: Id
  readonly label: string
  readonly icon: IconGlyph
}

export interface TabBarProps<Id extends string> {
  readonly items: readonly TabBarItem<Id>[]
  readonly active: Id
  readonly onSelect: (id: Id) => void
  /** The navigation landmark's accessible name. */
  readonly label: string
  readonly className?: string
}

/**
 * The app's bottom navigation: a glass dock that floats above the safe area, so the screen scrolls
 * behind it. Each destination is a 44px-or-taller target within thumb reach. Only the dock takes
 * presses; the room around it passes them to the page.
 */
export const TabBar = <Id extends string>({ items, active, onSelect, label, className }: TabBarProps<Id>) => {
  const { transition } = useSpring("snappy")
  const layoutId = useId()
  return (
    <nav
      aria-label={label}
      className={cx("pointer-events-none px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))]", className)}
    >
      <LiquidPanel
        as="ul"
        data-tab-dock=""
        className="pointer-events-auto mx-auto max-w-lg shadow-floating"
        innerClassName="flex nest-tall-2"
      >
        {items.map((item) => {
          const selected = item.id === active
          return (
            <li key={item.id} className="flex-1">
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => {
                  onSelect(item.id)
                }}
                className={cx(
                  "relative flex min-h-13 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-tall pt-1.5 pb-1 transition-colors duration-150",
                  selected ? "text-on-selected" : "text-text-muted hover:text-text"
                )}
              >
                {selected ? (
                  <motion.span
                    aria-hidden="true"
                    layoutId={layoutId}
                    transition={transition}
                    className="selected-mark absolute inset-0 rounded-tall shadow-raised"
                  />
                ) : null}
                <motion.span
                  className="relative z-10 flex"
                  animate={{ scale: selected ? 1 : 0.92, y: selected ? -1 : 0 }}
                  transition={transition}
                >
                  <Icon icon={item.icon} size={24} />
                </motion.span>
                <span className={cx("relative z-10 text-caption", selected ? "font-semibold" : "font-medium")}>
                  {item.label}
                </span>
              </button>
            </li>
          )
        })}
      </LiquidPanel>
    </nav>
  )
}
