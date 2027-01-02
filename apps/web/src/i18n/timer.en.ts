import { countOf, formatHour, listOf, pluralForm } from "./plural.ts"
import type { TimerStrings } from "./timer.ts"

const minutesWord = { one: "minute", other: "minutes" }

export const timerEn: TimerStrings = {
  one: "Timer",
  several: "Timers",
  start: "Start timer",
  without: "No timer",
  goOnWithout: "Go on without a timer",
  readyAt: (time) => `Ready at ${formatHour("en", time)}`,
  standing: "Not started",
  paused: "Paused",
  timeUp: "Time is up",
  atEnd: "At the end",
  now: "Now",
  pause: "Pause",
  goOn: "Go on",
  clear: "Done, clear it",
  change: (minutes) => `${minutes < 0 ? "−" : "+"}${String(Math.abs(minutes))} min`,
  changeLabel: (minutes) =>
    `${String(Math.abs(minutes))} ${pluralForm("en", Math.abs(minutes), minutesWord)} ${minutes < 0 ? "less" : "more"}`,
  reset: (length) => `Reset to ${length}`,
  cancel: "Cancel timer",
  others: "Other timers",
  clearAll: "Clear all",
  clearAllTitle: (count) =>
    count === 2 ? "Clear both timers?" : `Clear all ${countOf("en", count, { one: "timer", other: "timers" })}?`,
  clearAllText: (names) => `${listOf("en", names)} stop counting. The steps you have done stay done.`,
  keep: "Keep them",
  step: (step) => `Step ${String(step)}`,
  left: (time) => `${time} left`
}
