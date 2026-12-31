import { motion } from "motion/react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"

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
  /** Turns into a vertical rail from the `lg` breakpoint up, for a desktop window. */
  readonly rail?: boolean
}

/** The app's bottom navigation: four destinations, each a 44px-or-taller target within thumb reach. */
export const TabBar = <Id extends string>({
  items,
  active,
  onSelect,
  label,
  className,
  rail = false
}: TabBarProps<Id>) => {
  const { transition } = useSpring("snappy")
  return (
    <nav
      aria-label={label}
      className={cx(
        "border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]",
        rail && "lg:border-t-0 lg:border-r lg:pt-4 lg:pl-[env(safe-area-inset-left)]",
        className
      )}
    >
      <ul className={cx("mx-auto flex max-w-lg", rail && "lg:flex-col lg:gap-1 lg:px-2")}>
        {items.map((item) => {
          const selected = item.id === active
          return (
            <li key={item.id} className={cx("flex-1", rail && "lg:flex-none")}>
              <button
                type="button"
                aria-current={selected ? "page" : undefined}
                onClick={() => {
                  onSelect(item.id)
                }}
                className={cx(
                  "flex min-h-14 w-full flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 transition-colors duration-150",
                  rail && "lg:flex-row lg:justify-start lg:gap-3 lg:rounded-md lg:px-3",
                  rail && selected && "lg:bg-surface-muted",
                  selected ? "text-text" : "text-text-muted hover:text-text"
                )}
              >
                <motion.span
                  className="flex"
                  animate={{ scale: selected ? 1 : 0.92, y: selected ? -1 : 0 }}
                  transition={transition}
                >
                  <Icon icon={item.icon} size={24} />
                </motion.span>
                <span className={cx("text-caption", selected ? "font-semibold" : "font-medium")}>{item.label}</span>
              </button>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
