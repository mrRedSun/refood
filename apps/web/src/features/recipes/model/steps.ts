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

/** An older step says how long it takes, not who does the work, so that is read from what it says. */
const guessedPace = (step: RecipeStep): Pace =>
  Option.match(step.timerSeconds, {
    onNone: () => "work",
    onSome: (seconds) =>
      seconds >= longWait || step.heat?._tag === "Oven" || (step.heat?._tag === "Hob" && step.heat.level === "low")
        ? "waiting"
        : "work"
  })

/**
 * What the step says of itself; else a timed step waits when it is long, or when it is on low heat or
 * in the oven, and everything else is work.
 */
export const stepPace = (step: RecipeStep): Pace => {
  if (step.handsOn === undefined) return guessedPace(step)
  return step.handsOn ? "work" : "waiting"
}

/** The share of the line of time a step takes. Long waits are pressed together, so short work still shows. */
export const timeWeight = (step: RecipeStep): number =>
  Math.pow(Option.getOrElse(step.timerSeconds, () => 120) / 60, 0.8)
