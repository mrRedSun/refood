import { stepParts, type RecipeStep, type StepUse } from "@refood/domain"
import { Option } from "effect"

// What the screens read off a step, as plain values.

/** The uses of a step that its sentence does not name, so they are listed after it. */
export const unnamedUses = (step: RecipeStep): readonly StepUse[] => {
  const named = new Set(stepParts(step).flatMap((part) => (part._tag === "Use" ? [part.use] : [])))
  return (step.uses ?? []).filter((_, index) => !named.has(index))
}

/** Whether the cook's hands are busy for a step, or the dish cooks by itself. */
export type Pace = "work" | "waiting"

/** From this many seconds a timed step is taken to need no one at the stove. */
const longWait = 10 * 60

/**
 * A Recipe says how long a step takes, not who does the work, so this is read from what it says: a
 * timed step waits when it is long, or when it is on low heat or in the oven. Everything else is work.
 */
export const stepPace = (step: RecipeStep): Pace =>
  Option.match(step.timerSeconds, {
    onNone: () => "work",
    onSome: (seconds) =>
      seconds >= longWait || step.heat?._tag === "Oven" || (step.heat?._tag === "Hob" && step.heat.level === "low")
        ? "waiting"
        : "work"
  })

/** The share of the line of time a step takes. Long waits are pressed together, so short work still shows. */
export const timeWeight = (step: RecipeStep): number =>
  Math.pow(Option.getOrElse(step.timerSeconds, () => 120) / 60, 0.8)
