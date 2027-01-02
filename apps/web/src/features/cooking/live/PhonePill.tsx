import { ChevronUp, cx, formatClock, Icon, useSpring } from "@refood/ui"
import { Option } from "effect"
import { AnimatePresence, motion } from "motion/react"
import { useRef } from "react"
import { useRoom } from "../../../components/useRoom.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { LiveCooking } from "./liveCooking.ts"
import { LiveAnnouncement, LiveMark, useLiveNow } from "./parts.tsx"

const Pill = ({ live }: { readonly live: LiveCooking }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const now = useLiveNow(live)
  const ended = now.kind === "ended"
  return (
    <>
      <LiveAnnouncement now={now} />
      <button
        type="button"
        onClick={live.open}
        className={cx(
          "flex w-full cursor-pointer items-center gap-3 nest-tall-1.5 text-left shadow-floating transition-transform duration-150 active:scale-[0.98]",
          ended ? "border border-transparent bg-warning-soft text-on-warning-soft" : "glass glass-rim text-text"
        )}
      >
        <LiveMark now={now} />
        <span className="sr-only">{words.liveOpen}:</span>
        <span className="flex min-w-0 flex-1 flex-col">
          {ended ? (
            <>
              <span className="text-footnote font-semibold">{words.liveEnded(now.timer.step + 1)}</span>
              <span lang={live.locale} className="line-clamp-2 text-callout font-semibold break-words">
                {now.timer.cue}
              </span>
            </>
          ) : (
            <>
              <span lang={live.locale} className="truncate text-callout font-semibold">
                {live.title}
              </span>
              <span className="truncate text-footnote text-text-muted">
                {words.stepOf(live.step + 1, live.stepCount)}
                {now.kind === "paused" ? ` · ${words.livePaused}` : ""}
              </span>
            </>
          )}
        </span>
        {now.kind === "counting" || now.kind === "paused" ? (
          <span
            role="timer"
            className={cx("shrink-0 text-headline tabular-nums", now.kind === "paused" && "text-text-muted")}
          >
            {formatClock(now.leftMs)}
          </span>
        ) : null}
        {now.kind !== "step" && now.more > 0 ? (
          <span className="shrink-0 text-footnote font-semibold tabular-nums">
            <span aria-hidden="true">+{now.more}</span>
            <span className="sr-only">{words.liveMore(now.more)}</span>
          </span>
        ) : null}
        <Icon icon={ChevronUp} size={20} className="mr-1.5 shrink-0" />
      </button>
    </>
  )
}

/**
 * On a phone: a floating pill just above the tab bar, or at the bottom edge where a screen has no bar.
 * It takes room of its own, so it lies over no button and no input.
 */
export const PhonePill = ({
  live,
  above
}: {
  readonly live: Option.Option<LiveCooking>
  readonly above: "tabs" | "edge"
}) => {
  const { reduced, transition } = useSpring("gentle")
  const pill = useRef<HTMLDivElement>(null)
  useRoom(pill, "--pill-room", Option.isSome(live))
  // It folds down into its place from the screen above, and opens back up out of it.
  const away = reduced ? { opacity: 0 } : { opacity: 0, y: 24, scale: 0.9 }
  return (
    <div
      className={cx(
        "notice-motion pointer-events-none fixed inset-x-0 z-30 px-3 pb-2",
        above === "tabs" ? "bottom-(--tabs-room)" : "bottom-[var(--notice-room,0px)]"
      )}
    >
      <AnimatePresence>
        {Option.match(live, {
          onNone: () => null,
          onSome: (cooking) => (
            <motion.div
              key="pill"
              ref={pill}
              data-live-pill=""
              initial={away}
              animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={away}
              transition={transition}
              className="pointer-events-auto mx-auto max-w-lg origin-bottom"
            >
              <Pill live={cooking} />
            </motion.div>
          )
        })}
      </AnimatePresence>
    </div>
  )
}
