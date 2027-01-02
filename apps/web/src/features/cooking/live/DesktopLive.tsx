// The pill's places on a tablet or laptop: in the sidebar, above the Member. On the narrow rail there
// is no room to say what to do, so a timer that has ended also says it across the top of the screen.
import { Button, cx, formatClock, useSpring } from "@refood/ui"
import { Option } from "effect"
import { motion } from "motion/react"
import { useRoomy } from "../../../app/layout.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { LiveCooking } from "./liveCooking.ts"
import { LiveAnnouncement, LiveMark, useLiveNow } from "./parts.tsx"

const Card = ({ live }: { readonly live: LiveCooking }) => {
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
        title={`${words.liveOpen}: ${live.title}`}
        className={cx(
          "flex w-full cursor-pointer flex-col items-center gap-1.5 rounded-tall px-0.5 py-1.5 text-center shadow-floating transition-transform duration-150 active:scale-[0.98] xl:items-stretch xl:p-3 xl:text-left",
          ended ? "border border-transparent bg-warning-soft text-on-warning-soft" : "glass glass-rim text-text"
        )}
      >
        <span className="flex items-center justify-center gap-2.5 xl:justify-start">
          <LiveMark now={now} />
          {now.kind === "counting" || now.kind === "paused" ? (
            <span
              role="timer"
              className={cx("hidden text-title tabular-nums xl:block", now.kind === "paused" && "text-text-muted")}
            >
              {formatClock(now.leftMs)}
            </span>
          ) : null}
          {now.kind !== "step" && now.more > 0 ? (
            <span className="hidden text-footnote font-semibold tabular-nums xl:block">
              <span aria-hidden="true">+{now.more}</span>
              <span className="sr-only">{words.liveMore(now.more)}</span>
            </span>
          ) : null}
        </span>
        {now.kind === "counting" || now.kind === "paused" ? (
          <span className="text-caption font-semibold tabular-nums xl:hidden">{formatClock(now.leftMs)}</span>
        ) : null}
        <span className="sr-only">{words.liveOpen}:</span>
        <span className="sr-only xl:not-sr-only xl:flex xl:flex-col xl:gap-0.5">
          {ended ? (
            <>
              <span className="text-footnote font-semibold">{words.liveEnded(now.timer.step + 1)}</span>
              <span lang={live.locale} className="line-clamp-4 text-callout font-semibold break-words">
                {now.timer.cue}
              </span>
              <span lang={live.locale} className="truncate text-footnote">
                {live.title}
              </span>
            </>
          ) : (
            <>
              <span lang={live.locale} className="line-clamp-2 text-callout font-semibold break-words">
                {live.title}
              </span>
              <span className="text-footnote text-text-muted">
                {words.stepOf(live.step + 1, live.stepCount)}
                {now.kind === "paused" ? ` · ${words.livePaused}` : ""}
              </span>
            </>
          )}
        </span>
      </button>
    </>
  )
}

export const SidebarPill = ({ live }: { readonly live: Option.Option<LiveCooking> }) => {
  const { reduced, transition } = useSpring("gentle")
  const away = reduced ? { opacity: 0 } : { opacity: 0, y: 16, scale: 0.94 }
  return Option.match(live, {
    onNone: () => null,
    onSome: (cooking) => (
      <motion.div
        data-live-pill=""
        initial={away}
        animate={reduced ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
        transition={transition}
        className="origin-bottom"
      >
        <Card live={cooking} />
      </motion.div>
    )
  })
}

const Bar = ({ live }: { readonly live: LiveCooking }) => {
  const { t } = useI18n()
  const words = t.kitchen.cooking
  const now = useLiveNow(live)
  if (now.kind !== "ended") return null
  return (
    <div className="flex items-center gap-3 bg-warning-soft py-2 pr-3 pl-5 text-on-warning-soft">
      <p className="min-w-0 flex-1 text-callout">
        <span className="font-semibold">{words.liveEnded(now.timer.step + 1)}. </span>
        <span lang={live.locale}>{now.timer.cue}</span>
      </p>
      <Button variant="secondary" onClick={live.open}>
        {words.liveOpen}
      </Button>
    </div>
  )
}

export const EndedBar = ({ live }: { readonly live: Option.Option<LiveCooking> }) => {
  const roomy = useRoomy()
  return roomy || Option.isNone(live) ? null : <Bar live={live.value} />
}
