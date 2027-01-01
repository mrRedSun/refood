import { ArrowDown, cx, Icon, useSpring } from "@refood/ui"
import { AnimatePresence, motion } from "motion/react"
import { useLayoutEffect, useRef, type ReactNode } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { endMark } from "./usePlace.ts"
import { useToNewest } from "./useToNewest.ts"
import type { ChatView } from "./useChatView.ts"

/**
 * The composer's holder under a conversation, in both layouts, with the button to the newest message
 * floating just above it, so that it keeps its distance as the input grows and the keyboard opens.
 * `edge` puts the button's right side in line with the conversation's.
 */
export const ChatDock = ({
  view,
  className,
  edge,
  children
}: {
  readonly view: ChatView
  readonly className: string
  readonly edge: string
  readonly children: ReactNode
}) => {
  const { t } = useI18n()
  const { reduced, transition } = useSpring("snappy")
  const end = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const { session } = view
  const { shown, go } = useToNewest(end, dock, {
    ready: session.history === "ready" && session.conversation.length > 0,
    entries: session.conversation.length,
    writing: session.streaming,
    thread: session.threadId,
    place: session.place
  })

  // A button that goes with the focus on it leaves the focus on the conversation it moved.
  useLayoutEffect(() => {
    if (shown || button.current === null || document.activeElement !== button.current) return
    const conversation = end.current?.previousElementSibling
    if (conversation instanceof HTMLElement) conversation.focus({ preventScroll: true })
  }, [shown])

  const small = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.8 }

  return (
    <>
      <div ref={end} aria-hidden="true" {...{ [endMark]: "" }} />
      <div ref={dock} data-dock="" className={className}>
        <AnimatePresence>
          {shown ? (
            <motion.button
              ref={button}
              key="to-newest"
              type="button"
              data-to-newest=""
              aria-label={session.streaming ? t.chat.toReply : t.chat.toNewest}
              onClick={go}
              initial={small}
              animate={reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }}
              exit={small}
              transition={transition}
              className={cx(
                "glass glass-rim absolute bottom-full mb-2 flex size-11 cursor-pointer items-center justify-center rounded-control text-text shadow-floating",
                edge
              )}
            >
              <Icon icon={ArrowDown} size={20} />
              {session.streaming ? (
                // The reply is still being written down there.
                <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-2.5 rounded-full bg-accent" />
              ) : null}
            </motion.button>
          ) : null}
        </AnimatePresence>
        {children}
      </div>
    </>
  )
}
