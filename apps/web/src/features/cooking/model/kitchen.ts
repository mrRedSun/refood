// The one cooking in progress on this device. It goes on while its screen is folded, and ends only when
// it is ended or finished, or has been left alone for longer than a meal takes. Pure.
import { type Locale, type RecipeId, type RecipeRevisionId, type Servings } from "@refood/domain"
import { Option } from "effect"
import type { Week } from "../../../api/planApi.ts"
import { sessionReducer, startSession, type Session, type SessionEvent } from "./session.ts"

/** What is being cooked: enough to show it, and to return to it, without reading the Recipe again. */
export interface Dish {
  readonly recipeId: RecipeId
  readonly revisionId: RecipeRevisionId
  readonly title: string
  /** The language being cooked in. */
  readonly locale: Locale
  /** For each step, what to do when a timer of it ends. */
  readonly cues: readonly string[]
  readonly initialServings: Servings
  /** The planned week this cooking was opened from, for the way back. */
  readonly plan: Option.Option<Week>
}

export interface InProgress {
  readonly dish: Dish
  readonly session: Session
  /** When the cook last did something with it. */
  readonly touchedAt: number
}

/**
 * How long after its last change, or after its last running timer ends, a cooking is still in progress.
 * Longer than the pause in any one meal's cooking, and short enough that the next meal starts clean.
 */
export const sessionLifetimeMs = 6 * 60 * 60 * 1000

/** Whether timers last touched at `touchedAt`, and run out since, have been left alone for too long. */
export const lapsed = (timers: Session["timers"], touchedAt: number, now: number): boolean => {
  const ends = Object.values(timers).flatMap((timer) => (timer.state._tag === "Running" ? [timer.state.endsAt] : []))
  return now - Math.max(touchedAt, ...ends) > sessionLifetimeMs
}

export const expired = ({ session, touchedAt }: InProgress, now: number): boolean =>
  lapsed(session.timers, touchedAt, now)

/** Whether there is anything to lose: a step gone to, a tick, a timer or other servings. */
export const hasProgress = ({ session, dish }: InProgress): boolean =>
  session.step > 0 ||
  session.servings !== dish.initialServings ||
  session.checked.size > 0 ||
  Object.keys(session.timers).length > 0

/** `busy`: another Recipe is being cooked, and opening this one would lose its place or timers. */
export type Admission = "own" | "free" | "busy"

export const admit = (current: Option.Option<InProgress>, recipeId: RecipeId): Admission =>
  Option.match(current, {
    onNone: () => "free",
    onSome: (cooking) => (cooking.dish.recipeId === recipeId ? "own" : hasProgress(cooking) ? "busy" : "free")
  })

/**
 * The session over an edited Recipe. The step and the timers stay, as far as the method still reaches;
 * the ticks go, since they are by position in a list that may have changed.
 */
const carriedOver = (session: Session, stepCount: number): Session => {
  const timers = Object.fromEntries(Object.entries(session.timers).filter(([, timer]) => timer.step < stepCount))
  return sessionReducer({ ...session, stepCount, checked: new Set(), timers }, { _tag: "WentTo", step: session.step })
}

export type KitchenEvent =
  /** The cooking screen of a Recipe is open. Nothing happens while another one is busy. */
  | { readonly _tag: "Opened"; readonly dish: Dish; readonly now: number }
  | { readonly _tag: "Acted"; readonly recipeId: RecipeId; readonly event: SessionEvent; readonly now: number }
  /** Marks the timers that have run out. */
  | { readonly _tag: "Ticked"; readonly now: number }
  /** Ended or finished by the cook. */
  | { readonly _tag: "Ended"; readonly recipeId: RecipeId }

const opened = (current: Option.Option<InProgress>, dish: Dish, now: number): Option.Option<InProgress> => {
  const fresh = (): Option.Option<InProgress> =>
    Option.some({ dish, session: startSession(dish.cues.length, dish.initialServings), touchedAt: now })
  switch (admit(current, dish.recipeId)) {
    case "busy":
      return current
    case "free":
      return fresh()
    case "own":
      return Option.flatMap(current, (cooking) => {
        // Nothing done yet, so the servings asked for now are the ones meant.
        if (!hasProgress(cooking)) return fresh()
        const session =
          cooking.dish.revisionId === dish.revisionId ? cooking.session : carriedOver(cooking.session, dish.cues.length)
        // The servings it began at and the week it came from stay, unless this opening names a week.
        const kept = {
          ...dish,
          initialServings: cooking.dish.initialServings,
          plan: Option.orElse(dish.plan, () => cooking.dish.plan)
        }
        return Option.some({ dish: kept, session, touchedAt: now })
      })
  }
}

export const kitchenReducer = (current: Option.Option<InProgress>, event: KitchenEvent): Option.Option<InProgress> => {
  switch (event._tag) {
    case "Opened":
      return opened(current, event.dish, event.now)
    case "Acted":
      return Option.map(current, (cooking) =>
        cooking.dish.recipeId === event.recipeId
          ? { ...cooking, session: sessionReducer(cooking.session, event.event), touchedAt: event.now }
          : cooking
      )
    case "Ticked":
      return Option.flatMap(current, (cooking) => {
        if (expired(cooking, event.now)) return Option.none()
        const session = sessionReducer(cooking.session, { _tag: "Ticked", now: event.now })
        // The same value when nothing ran out, so nothing is written or drawn again.
        return session === cooking.session ? current : Option.some({ ...cooking, session })
      })
    case "Ended":
      return Option.filter(current, (cooking) => cooking.dish.recipeId !== event.recipeId)
  }
}
