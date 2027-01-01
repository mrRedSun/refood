import { AnimatePresence, motion, useIsPresent } from "motion/react"
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from "react"
import { cx } from "../cx.ts"
import { useLatest } from "../hooks/useLatest.ts"
import { Icon, type IconGlyph } from "../icons.tsx"
import { setRoom } from "../motion/noticeRoom.ts"
import { useSpring } from "../motion/reducedMotion.ts"

export interface ToastProps {
  /** Whether the toast shows. */
  readonly open: boolean
  /**
   * Names this notice. A new id restarts the timer and the entrance, even for the same message, so
   * give each notice its own id, for example from a counter.
   */
  readonly id: string | number
  readonly message: string
  /** An action such as Undo. Keep it reachable elsewhere too: a toast is a shortcut, not the only way. */
  readonly actionLabel?: string
  readonly onAction?: () => void
  readonly actionIcon?: IconGlyph
  /**
   * Called when the timer runs out, and before the action, so the action may open the next toast. Its
   * identity may change on every render without restarting the timer.
   */
  readonly onDismiss: () => void
  /** Milliseconds the toast stays, not counting the time it is hovered or holds focus. */
  readonly duration?: number
  readonly className?: string
}

/**
 * Takes room for the card while it is here to stay, and gives it back as the card starts to leave, so
 * the two move together.
 */
const useNoticeRoom = (card: RefObject<HTMLDivElement | null>, present: boolean) => {
  useLayoutEffect(() => {
    const element = card.current
    if (!present || element === null) return
    const take = () => {
      setRoom("--notice-room", element.offsetHeight)
    }
    take()
    // A narrower window wraps the message onto more lines.
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(take)
    observer?.observe(element)
    return () => {
      observer?.disconnect()
      setRoom("--notice-room", 0)
    }
  }, [card, present])
}

/**
 * A short notice, placed by `className` and announced politely. Its timer pauses while the pointer rests on it
 * or focus is inside it, so a keyboard or screen-reader user who reaches its action keeps it.
 */
export const Toast = ({ open, id, className, ...card }: ToastProps) => (
  <div
    role="status"
    aria-live="polite"
    // One cell, so that a notice and the one replacing it lie on each other.
    className={cx("pointer-events-none fixed inset-x-0 z-50 grid items-end justify-items-center px-4", className)}
  >
    <AnimatePresence>{open ? <ToastCard key={id} {...card} /> : null}</AnimatePresence>
  </div>
)

type ToastCardProps = Omit<ToastProps, "open" | "id" | "className">

const ToastCard = ({ message, actionLabel, onAction, actionIcon, onDismiss, duration = 5000 }: ToastCardProps) => {
  const { reduced, transition } = useSpring("gentle")
  const present = useIsPresent()
  const element = useRef<HTMLDivElement>(null)
  useNoticeRoom(element, present)
  const latestOnDismiss = useLatest(onDismiss)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const remaining = useRef(duration)
  const paused = hovered || focused

  // Counts down only while shown and not paused; a pause keeps what was left. An exiting card, one
  // that a newer notice replaced, never dismisses.
  useEffect(() => {
    if (!present || paused) return
    const startedAt = Date.now()
    const timer = window.setTimeout(() => {
      latestOnDismiss.current()
    }, remaining.current)
    return () => {
      window.clearTimeout(timer)
      remaining.current = Math.max(0, remaining.current - (Date.now() - startedAt))
    }
  }, [present, paused, latestOnDismiss])

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
      setFocused(false)
    }
  }

  return (
    <motion.div
      ref={element}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
      animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
      transition={transition}
      onPointerEnter={() => {
        setHovered(true)
      }}
      onPointerLeave={() => {
        setHovered(false)
      }}
      onFocus={() => {
        setFocused(true)
      }}
      onBlur={onBlur}
      className="glass-strong glass-rim pointer-events-auto col-start-1 row-start-1 flex min-h-12 w-full max-w-md items-center gap-3 rounded-xl py-1 pl-4 pr-1 text-text shadow-popover"
    >
      <span className="flex-1 text-callout">{message}</span>
      {actionLabel === undefined || onAction === undefined ? null : (
        <button
          type="button"
          onClick={() => {
            onDismiss()
            onAction()
          }}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-callout font-semibold text-accent transition-colors hover:bg-surface-muted"
        >
          {actionIcon === undefined ? null : <Icon icon={actionIcon} size={16} />}
          {actionLabel}
        </button>
      )}
    </motion.div>
  )
}
