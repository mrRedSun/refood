import { setRoom, useSpring } from "@refood/ui"
import { AnimatePresence, motion } from "motion/react"
import { useLayoutEffect, useRef, type ReactNode } from "react"

export interface BottomCardProps {
  readonly shown: boolean
  /** The card's accessible name. */
  readonly label: string
  readonly children: ReactNode
}

/**
 * A card above the tab bar of a phone that waits for an answer. It takes room of its own
 * (`--card-room`), so it lies over no button and no input. One at a time.
 */
export const BottomCard = ({ shown, label, children }: BottomCardProps) => {
  const { reduced, transition } = useSpring("gentle")
  const card = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const element = card.current
    if (!shown || element === null) return
    const take = () => {
      setRoom("--card-room", element.offsetHeight)
    }
    take()
    // Its sentence wraps differently in a narrower window, and in the other language.
    const sizes = new ResizeObserver(take)
    sizes.observe(element)
    return () => {
      sizes.disconnect()
      setRoom("--card-room", 0)
    }
  }, [shown])

  const away = reduced ? { opacity: 0 } : { opacity: 0, y: 16 }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-(--tabs-room) z-20 px-3 pb-2">
      <AnimatePresence>
        {shown ? (
          <motion.div
            ref={card}
            role="region"
            aria-label={label}
            data-bottom-card=""
            initial={away}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={away}
            transition={transition}
            className="glass-strong glass-rim pointer-events-auto mx-auto max-w-lg rounded-xl p-3 shadow-floating"
          >
            {children}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
