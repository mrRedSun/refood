// What the pill shows, whoever supplies it: a Recipe cooked on this device, or a MealPrep whose
// progress is on the server. Pure.
import type { Locale } from "@refood/domain"
import { isDone, remainingMs, type TimerState } from "@refood/ui"
import { Option } from "effect"

export interface LiveTimer {
  readonly key: string
  /** The step it belongs to, from 0. */
  readonly step: number
  readonly state: TimerState
  /** What to do when it ends, in the language being cooked in. */
  readonly cue: string
}

export interface LiveCooking {
  /** What is being cooked. */
  readonly title: string
  /** The language of the title and the cues. */
  readonly locale: Locale
  /** The step the cook is on, from 0. */
  readonly step: number
  readonly stepCount: number
  readonly timers: readonly LiveTimer[]
  /** Goes back to the cooking, where it was left. */
  readonly open: () => void
}

/** The one thing to say about the timers. `more` counts the others that run, wait or have ended. */
export type LiveNow =
  | { readonly kind: "step" }
  | { readonly kind: "ended"; readonly timer: LiveTimer; readonly more: number }
  | { readonly kind: "counting"; readonly timer: LiveTimer; readonly leftMs: number; readonly more: number }
  | { readonly kind: "paused"; readonly timer: LiveTimer; readonly leftMs: number; readonly more: number }

/**
 * A timer that has ended comes before any that still counts, the longest waiting first. Then the one
 * that ends first, and a paused one only when nothing counts.
 */
export const liveNow = (timers: readonly LiveTimer[], at: number): LiveNow => {
  const set = timers.filter((timer) => timer.state._tag !== "Idle")
  const byLeft = [...set].sort((a, b) => remainingMs(a.state, at) - remainingMs(b.state, at))
  const endsAt = ({ state }: LiveTimer) => (state._tag === "Running" ? state.endsAt : 0)
  const ended = set.filter((timer) => isDone(timer.state, at)).sort((a, b) => endsAt(a) - endsAt(b))
  const more = set.length - 1
  const [longest] = ended
  if (longest !== undefined) return { kind: "ended", timer: longest, more }
  const first = byLeft.find((timer) => timer.state._tag === "Running") ?? byLeft[0]
  if (first === undefined) return { kind: "step" }
  const kind = first.state._tag === "Running" ? "counting" : "paused"
  return { kind, timer: first, leftMs: remainingMs(first.state, at), more }
}

/** How soon a cooking asks for the cook: what has ended first, then what ends first. */
const urgency = ({ timers }: LiveCooking, at: number): number => {
  const now = liveNow(timers, at)
  switch (now.kind) {
    case "ended":
      return now.timer.state._tag === "Running" ? now.timer.state.endsAt - at : 0
    case "counting":
      return now.leftMs
    case "paused":
    case "step":
      return Infinity
  }
}

/** The one the pill shows when both a Recipe and a MealPrep are being cooked; the Recipe when it does not matter. */
export const foremost = (
  recipe: Option.Option<LiveCooking>,
  prep: Option.Option<LiveCooking>,
  at: number
): Option.Option<LiveCooking> =>
  Option.isSome(recipe) && Option.isSome(prep)
    ? urgency(prep.value, at) < urgency(recipe.value, at)
      ? prep
      : recipe
    : Option.orElse(recipe, () => prep)
