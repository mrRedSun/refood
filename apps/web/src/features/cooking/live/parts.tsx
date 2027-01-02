// What the pill's compositions share: the clock behind them, the mark in front, and the words read out.
import { ChefHat, Icon, Ring, Timer } from "@refood/ui"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useTicking } from "../Kitchen.tsx"
import { liveNow, type LiveCooking, type LiveNow } from "./liveCooking.ts"

export const useLiveNow = (live: LiveCooking): LiveNow => {
  const at = useTicking(live.timers.some((timer) => timer.state._tag === "Running"))
  return liveNow(live.timers, at)
}

/** A ring that fills as the timer runs, or the sign of cooking or of a timer that has ended. */
export const LiveMark = ({ now }: { readonly now: LiveNow }) => {
  switch (now.kind) {
    case "step":
      return (
        <span className="grid size-11 shrink-0 place-items-center rounded-control bg-accent-soft text-on-accent-soft">
          <Icon icon={ChefHat} size={22} />
        </span>
      )
    case "ended":
      return (
        <span className="grid size-11 shrink-0 place-items-center rounded-control bg-on-warning-soft text-warning-soft">
          <Icon icon={Timer} size={22} />
        </span>
      )
    case "counting":
    case "paused":
      return (
        <Ring
          large
          sign={now.kind === "paused" ? "pause" : "timer"}
          progress={1 - now.leftMs / Math.max(1, now.timer.state.durationMs)}
        />
      )
  }
}

/** Says that a timer has ended, whichever screen the Member is on. */
export const LiveAnnouncement = ({ now }: { readonly now: LiveNow }) => {
  const { t } = useI18n()
  return (
    <p className="sr-only" role="status" aria-live="assertive">
      {now.kind === "ended" ? `${t.kitchen.cooking.liveEnded(now.timer.step + 1)}. ${now.timer.cue}` : ""}
    </p>
  )
}
