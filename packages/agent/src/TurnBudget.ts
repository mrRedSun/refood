import { type Locale } from "@refood/domain"
import { Duration, Option } from "effect"

// When a turn takes its last step, and what it says then. A limit never ends a turn in an error.

/** What a turn has left of a limit. */
export type Limit = "steps" | "toolCalls" | "tokens" | "time"

export interface BudgetLimits {
  readonly maxSteps: number
  readonly maxToolCalls: number
  readonly maxTokens: number
  readonly turnTimeout: Duration.Duration
  /** How much of `turnTimeout` is kept for the last step. */
  readonly closingReserve: Duration.Duration
}

export interface Spent {
  /** The number of the step that would start now, the first being 1. */
  readonly step: number
  readonly toolCalls: number
  readonly tokens: number
  /** What the step before took, which the next two are taken to need as well. */
  readonly lastStepTokens: number
  readonly elapsedMillis: number
}

export const outOfTime = (elapsedMillis: number, limits: BudgetLimits): boolean =>
  elapsedMillis >= Duration.toMillis(limits.turnTimeout) - Duration.toMillis(limits.closingReserve)

/** The limit that makes the step about to start the last one, if any does. */
export const reachedLimit = (spent: Spent, limits: BudgetLimits): Option.Option<Limit> => {
  if (spent.step >= limits.maxSteps) return Option.some("steps")
  if (spent.toolCalls >= limits.maxToolCalls) return Option.some("toolCalls")
  // Room for one more step with tools and the one after it, each about as large as the last.
  if (spent.tokens + 2 * spent.lastStepTokens >= limits.maxTokens) return Option.some("tokens")
  return outOfTime(spent.elapsedMillis, limits) ? Option.some("time") : Option.none()
}

/** What the model is told before the last step. It is refood's own, so it stands outside any quoting. */
export const closingNote = `This turn has reached its limit, which is nothing the Member did. This is your last step, and no tool can run in it. Answer now, from what tool results confirm:
- First what is missing or not done.
- Then, briefly, what was done.
- End by saying that they can write "continue" (in Ukrainian "продовжуйте") and you will go on from there. Name what is left, since you will not see these tool results again.`

/** What a Member reads when the last step said nothing of its own. */
export const stoppedWords = (locale: Locale, changed: boolean): string => {
  switch (locale) {
    case "en":
      return `I had to stop before finishing.${changed ? " What I already changed stays, and you can undo it." : ""} Write “continue” and I will go on from there.`
    case "uk":
      return `Довелося зупинитися, не закінчивши.${changed ? " Те, що вже зроблено, лишається, і це можна скасувати." : ""} Напишіть «продовжуйте», і я продовжу звідси.`
  }
}

/**
 * A step's calls in the order they run: calls that only read, side by side in one group, and every
 * other call alone, after all that was asked before it.
 */
export const grouped = <A>(calls: readonly A[], readsOnly: (call: A) => boolean): readonly (readonly A[])[] =>
  calls.reduce<readonly (readonly A[])[]>((groups, call) => {
    const last = groups.at(-1)
    const first = last?.[0]
    return last !== undefined && first !== undefined && readsOnly(first) && readsOnly(call)
      ? [...groups.slice(0, -1), [...last, call]]
      : [...groups, [call]]
  }, [])
