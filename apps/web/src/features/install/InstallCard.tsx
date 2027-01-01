import { Button, setRoom, useSpring } from "@refood/ui"
import { AnimatePresence, motion } from "motion/react"
import { useLayoutEffect, useRef } from "react"
import { useMediaQuery } from "../../app/layout.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useInstall } from "./InstallContext.tsx"

/**
 * The one offer to install, above the tab bar of a phone. It takes room of its own (`--card-room`), so
 * it lies over no button and no input, and it stays away while the chef is replying.
 */
export const InstallCard = () => {
  const { t } = useI18n()
  const { offer, install, later } = useInstall()
  const { streaming } = useChatSession()
  const touch = useMediaQuery("(pointer: coarse)")
  const { reduced, transition } = useSpring("gentle")
  const card = useRef<HTMLDivElement>(null)
  const shown = offer._tag === "Available" && offer.card && touch && !streaming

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
            aria-label={t.install.title}
            data-install-card=""
            initial={away}
            animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0 }}
            exit={away}
            transition={transition}
            className="glass-strong glass-rim pointer-events-auto mx-auto grid max-w-lg grid-cols-[auto_1fr] gap-x-3 gap-y-2 rounded-xl p-3 shadow-floating"
          >
            <img src="/icon.svg" alt="" className="size-11 rounded-md border border-border" />
            <p className="self-center text-callout text-text">{t.install.offer}</p>
            <div className="col-start-2 flex flex-wrap gap-2">
              <Button onClick={install}>{t.install.accept}</Button>
              <Button variant="ghost" onClick={later}>
                {t.install.later}
              </Button>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  )
}
