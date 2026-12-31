import { AnimatePresence, motion } from "motion/react"
import { useEffect } from "react"
import { cx } from "../cx.ts"
import { Icon, type IconGlyph } from "../icons.tsx"
import { useSpring } from "../motion/reducedMotion.ts"

export interface ToastProps {
  /** Whether the toast shows. Changing `message` while open restarts its timer. */
  readonly open: boolean
  readonly message: string
  /** An action such as Undo. */
  readonly actionLabel?: string
  readonly onAction?: () => void
  readonly actionIcon?: IconGlyph
  /** Called when the timer runs out, and before the action, so the action may open the next toast. */
  readonly onDismiss: () => void
  /** Milliseconds before the toast leaves on its own. */
  readonly duration?: number
  readonly className?: string
}

/** A short notice above the tab bar, announced politely. Undo lives here after an agent change. */
export const Toast = ({
  open,
  message,
  actionLabel,
  onAction,
  actionIcon,
  onDismiss,
  duration = 5000,
  className
}: ToastProps) => {
  const { reduced, transition } = useSpring("gentle")

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(onDismiss, duration)
    return () => {
      window.clearTimeout(timer)
    }
  }, [open, message, duration, onDismiss])

  return (
    <div
      role="status"
      aria-live="polite"
      className={cx("pointer-events-none fixed inset-x-0 z-50 flex justify-center px-4", className)}
    >
      <AnimatePresence>
        {open ? (
          <motion.div
            key={message}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.98 }}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.98 }}
            transition={transition}
            className="pointer-events-auto flex min-h-12 w-full max-w-md items-center gap-3 rounded-lg bg-primary py-1 pl-4 pr-1 text-on-primary shadow-sheet"
          >
            <span className="flex-1 text-callout">{message}</span>
            {actionLabel === undefined || onAction === undefined ? null : (
              <button
                type="button"
                onClick={() => {
                  onDismiss()
                  onAction()
                }}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 text-callout font-semibold text-on-primary transition-opacity hover:opacity-80"
              >
                {actionIcon === undefined ? null : <Icon icon={actionIcon} size={16} />}
                {actionLabel}
              </button>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
