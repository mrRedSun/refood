import { useSpring } from "@refood/ui"
import { AnimatePresence, motion } from "motion/react"
import { useRef, type ReactNode } from "react"
import { useRoom } from "./useRoom.ts"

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

  useRoom(card, "--card-room", shown)

  const away = reduced ? { opacity: 0 } : { opacity: 0, y: 16 }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--tabs-room)+var(--pill-room,0px))] z-20 px-3 pb-2">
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
            className="glass-strong glass-rim pointer-events-auto mx-auto max-w-lg nest-control-3 shadow-floating"
          >
            {children}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
