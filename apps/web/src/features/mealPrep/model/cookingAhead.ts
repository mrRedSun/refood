// What the Plan and the list of meal preps say about cooking ahead: which session is next, the
// others in the order they are cooked, and which days and meals each one feeds. Pure.
import { addDays, type IsoDate, type Meal, type MealPrepSummary, type MealSlotId, type WeekView } from "@refood/domain"
import { standingOf, weekBand, type Standing } from "./weekBand.ts"

/** One meal prep as the Plan lists it. */
export interface Session {
  readonly prep: MealPrepSummary
  readonly standing: Standing
  /** Its place among the sessions cooked on the same day, when there are several. */
  readonly part: { readonly number: number; readonly of: number } | undefined
  /** The days of the week shown that it feeds, 0 for Monday, each once. */
  readonly days: readonly number[]
}

const byCooking = (a: MealPrepSummary, b: MealPrepSummary): number =>
  // Ids grow with time, so of one day the one made first comes first.
  a.cookOn < b.cookOn ? -1 : a.cookOn > b.cookOn ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0

/** The sessions in the order they are cooked, each numbered among those of its day. */
export const sessionsOf = (preps: readonly MealPrepSummary[], weekStart: IsoDate): readonly Session[] => {
  const sorted = preps.toSorted(byCooking)
  const sameDay = (prep: MealPrepSummary) => sorted.filter((other) => other.cookOn === prep.cookOn)
  return sorted.map((prep) => {
    const siblings = sameDay(prep)
    const days = [
      ...new Set(
        prep.meals.flatMap(({ date }) => {
          const day = [0, 1, 2, 3, 4, 5, 6].find((offset) => addDays(weekStart, offset) === date)
          return day === undefined ? [] : [day]
        })
      )
    ].toSorted((a, b) => a - b)
    return {
      prep,
      standing: standingOf(prep),
      part: siblings.length > 1 ? { number: siblings.indexOf(prep) + 1, of: siblings.length } : undefined,
      days
    }
  })
}

/** Cooking ahead in one week: the one to cook now or next, the others, and those that are over. */
export interface CookingAhead {
  readonly next: Session | undefined
  readonly others: readonly Session[]
  readonly finished: readonly Session[]
  readonly underway: number
  readonly toGo: number
}

const over = ({ standing }: Session) => standing._tag === "Ended"
const started = ({ standing }: Session) => standing._tag === "Underway" || standing._tag === "Cooked"

export const cookingAhead = (sessions: readonly Session[]): CookingAhead => {
  const open = sessions.filter((session) => !over(session))
  // What is on the stove comes first; else the first still to cook.
  const next = open.find(started) ?? open[0]
  return {
    next,
    others: open.filter((session) => session !== next),
    finished: sessions.filter(over),
    underway: open.filter(started).length,
    toGo: open.filter((session) => session.standing._tag === "Planned").length
  }
}

/** The session that makes each meal, for the meal's own line in the week. */
export const madeAheadBy = (sessions: readonly Session[]): ReadonlyMap<MealSlotId, Session> => {
  const makers = new Map<MealSlotId, Session>()
  for (const session of sessions)
    for (const { slotId } of session.prep.meals) if (!makers.has(slotId)) makers.set(slotId, session)
  return makers
}

/** The times of day a map of the week shows, each a mark in a day's cell. */
export const mapMeals: readonly Meal[] = ["breakfast", "lunch", "dinner", "snack"]

/** For each session, the meals it feeds on each day of the week, as the week map draws them. */
export const weekMap = (
  sessions: readonly Session[],
  weekStart: IsoDate
): readonly { readonly session: Session; readonly days: readonly (readonly Meal[])[] }[] =>
  sessions.map((session) => ({
    session,
    days: [0, 1, 2, 3, 4, 5, 6].map((offset) => {
      const date = addDays(weekStart, offset)
      const fed = new Set(session.prep.meals.filter((meal) => meal.date === date).map(({ meal }) => meal))
      return mapMeals.filter((meal) => fed.has(meal))
    })
  }))

/**
 * Whether the plan of the week it shows opens at its meal preps: in the current week, while one of them
 * is under way or still to cook. They stand right above today, which follows them.
 */
export const opensAtPreps = (
  view: Pick<WeekView, "weekStart" | "slots">,
  preps: readonly MealPrepSummary[],
  today: IsoDate
): boolean => {
  if (today < view.weekStart || today > addDays(view.weekStart, 6)) return false
  const band = weekBand(view, preps, today)
  return band._tag === "Preps" && cookingAhead(sessionsOf(band.preps, view.weekStart)).next !== undefined
}
