import { motion } from "motion/react"
import { useEffect, useRef, type KeyboardEvent, type RefObject } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"

export interface MenuItem {
  readonly label: string
  readonly icon: IconGlyph
  readonly onSelect: () => void
}

export interface MenuProps {
  readonly id: string
  /** The menu's accessible name, which its button also has. */
  readonly label: string
  readonly items: readonly MenuItem[]
  /** The button that opens it. Focus goes back there, and a press on it is left to it. */
  readonly button: RefObject<HTMLButtonElement | null>
  readonly onClose: () => void
  /** Where it floats from its positioned parent. */
  readonly className?: string
}

const entries = (menu: HTMLElement | null): readonly HTMLElement[] => [
  ...(menu?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
]

/**
 * A small floating menu. Focus goes to its first entry and moves with the arrows; Escape, Tab, a
 * choice and a press elsewhere close it. Place it outside any glass, or it cannot blur the page.
 */
export const Menu = ({ id, label, items, button, onClose, className }: MenuProps) => {
  const menu = useRef<HTMLDivElement>(null)
  const { reduced, transition } = useSpring("snappy")

  useEffect(() => {
    entries(menu.current)[0]?.focus({ preventScroll: true })
    const onPointerDown = (event: PointerEvent) => {
      const { target } = event
      if (!(target instanceof Node)) return
      if (menu.current?.contains(target) === true || button.current?.contains(target) === true) return
      onClose()
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
    }
  }, [button, onClose])

  const close = () => {
    button.current?.focus({ preventScroll: true })
    onClose()
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const all = entries(menu.current)
    const at = all.findIndex((entry) => entry === document.activeElement)
    const to = (index: number) => {
      event.preventDefault()
      all.at(index % all.length)?.focus()
    }
    switch (event.key) {
      case "ArrowDown":
        to(at + 1)
        break
      case "ArrowUp":
        to(at - 1)
        break
      case "Home":
        to(0)
        break
      case "End":
        to(-1)
        break
      case "Escape":
        event.preventDefault()
        event.stopPropagation()
        close()
        break
      case "Tab":
        close()
        break
      // Every other key is the browser's.
      default:
        break
    }
  }

  return (
    <motion.div
      ref={menu}
      id={id}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 8 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: 8 }}
      transition={transition}
      className={cx(
        "glass-strong glass-rim z-20 flex min-w-56 origin-bottom-left flex-col nest-control-1.5 shadow-popover",
        className
      )}
    >
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          onClick={() => {
            close()
            item.onSelect()
          }}
          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-control px-3 text-left text-body text-text transition-colors duration-150 hover:bg-surface-muted focus-visible:bg-surface-muted active:bg-surface-pressed dense:min-h-9 dense:text-callout"
        >
          <Icon icon={item.icon} size={20} />
          {item.label}
        </button>
      ))}
    </motion.div>
  )
}
