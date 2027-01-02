import { DateTime, Option, Result, Schema } from "effect"
import { addDays } from "./Calendar.ts"
import { IsoDate } from "./Dates.ts"
import { MealSlotId } from "./Ids.ts"
import {
  type FinishedDish,
  longestTimerSeconds,
  type MealPrep,
  type MealPrepContent,
  MealPrepPartNotFound,
  PrepAction,
  type PrepFood,
  PrepClock,
  PrepPlace,
  type PrepProgress,
  type PrepStep,
  type PrepTimer
} from "./MealPrep.ts"
import { mealsOfDish, type PlannedMeal, type PlannedMeals } from "./MealPrepPlan.ts"
import { MealState } from "./Meals.ts"
import { PantryAmount, PantryChange, PantryStockInput } from "./Pantry.ts"
import { PositiveQuantity } from "./Quantity.ts"
import type { RecipeOrigin } from "./Recipe.ts"
import { inThousandths } from "./Shopping.ts"
import { clipText } from "./Text.ts"

// Cooking a MealPrep: how long it takes, what comes next, where the food goes, and what finishing a
// dish does to its meals and the Pantry.

/** When one step is worked on and its timer runs, in minutes from the start. */
export const StepTimes = Schema.Struct({
  starts: Schema.Finite,
  ends: Schema.Finite,
  timerEnds: Schema.OptionFromNullOr(Schema.Finite)
})
export type StepTimes = typeof StepTimes.Type

/**
 * How the steps follow each other for one cook, and how long it all takes, putting the food away
 * included in both figures.
 */
export const PrepTimeline = Schema.Struct({
  steps: Schema.Array(StepTimes),
  handsOnMinutes: Schema.Finite,
  totalMinutes: Schema.Finite
})
export type PrepTimeline = typeof PrepTimeline.Type

/** The cook does one step after another, waiting only where a step waits for a timer. */
export const prepTimeline = ({
  steps,
  storingMinutes
}: Pick<MealPrepContent, "steps" | "storingMinutes">): PrepTimeline => {
  const times: StepTimes[] = []
  for (const step of steps) {
    const timers = (step.waitsFor ?? []).flatMap((named) =>
      Option.toArray(Option.flatMap(Option.fromUndefinedOr(times[named]), ({ timerEnds }) => timerEnds))
    )
    const starts = Math.max(times.at(-1)?.ends ?? 0, ...timers)
    const ends = starts + step.minutes
    const timerEnds = Option.map(Option.fromUndefinedOr(step.timer), ({ seconds }) => ends + seconds / 60)
    times.push({ starts, ends, timerEnds })
  }
  return {
    steps: times,
    handsOnMinutes: steps.reduce((sum, step) => sum + step.minutes, storingMinutes),
    totalMinutes:
      storingMinutes +
      Math.ceil(Math.max(0, ...times.flatMap(({ ends, timerEnds }) => [ends, ...Option.toArray(timerEnds)])))
  }
}

const amountOf = (thousandths: number, unit: PantryAmount["unit"]): PantryAmount => ({
  quantity: PositiveQuantity.make(thousandths / 1000),
  unit
})

/** How much of a food is made: the shares of its meals and the extra. */
export const madeOf = (food: PrepFood): PantryAmount =>
  amountOf(
    [...food.meals.map(({ quantity }) => quantity), ...(food.extra === undefined ? [] : [food.extra])].reduce(
      (sum, quantity) => sum + inThousandths(quantity),
      0
    ),
    food.unit
  )

/** Something that happened at the stove. Saying it twice changes nothing. */
export const PrepEvent = Schema.TaggedUnion({
  StepDone: { step: Schema.Int },
  StepReopened: { step: Schema.Int },
  /**
   * A timer that was already started goes on as it is, so that two devices count the same minutes. One
   * that stands at its whole length, as after a reset, starts.
   */
  TimerStarted: { step: Schema.Int },
  TimerPaused: { step: Schema.Int },
  TimerResumed: { step: Schema.Int },
  /** Says how long is left, so that a retried "one more minute" adds one minute. */
  TimerSet: {
    step: Schema.Int,
    secondsLeft: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: longestTimerSeconds }))
  },
  /** Back to the step's own length, without the minutes the cook added, and standing still until started. */
  TimerReset: { step: Schema.Int },
  /** Cancelled, or seen to at its end: the timer goes, and may be started again. The steps done stay as they are. */
  TimerStopped: { step: Schema.Int }
})
export type PrepEvent = typeof PrepEvent.Type

const Clock = PrepClock.fields.state.cases

/** How long a timer has left at `now`, 0 once it has ended. */
export const prepSecondsLeft = (clock: PrepClock, now: DateTime.Utc): number =>
  clock.state._tag === "Paused"
    ? clock.state.secondsLeft
    : Math.max(0, Math.ceil((DateTime.toEpochMillis(clock.state.endsAt) - DateTime.toEpochMillis(now)) / 1000))

/** Whether a timer waits at the full length its step gives it, as after a reset. */
export const standsAtStart = ({ seconds, state }: PrepClock, timer: PrepTimer): boolean =>
  state._tag === "Paused" && state.secondsLeft === seconds && seconds === timer.seconds

const runningFor = (seconds: number, now: DateTime.Utc) =>
  Clock.Running.make({ endsAt: DateTime.add(now, { seconds }) })

/**
 * Adds an event to what is done so far. Each event speaks of one step, so events of two devices
 * never undo each other; for the same step, the later one holds.
 */
export const withPrepEvent = (
  steps: readonly PrepStep[],
  progress: PrepProgress,
  event: PrepEvent,
  now: DateTime.Utc
): Result.Result<PrepProgress, MealPrepPartNotFound> => {
  const step = steps[event.step]
  if (step === undefined) {
    return Result.fail(new MealPrepPartNotFound({ part: "step" }))
  }
  /** Changes the step's timer; one that another device already stopped stays stopped. */
  const changed = (change: (clock: PrepClock) => PrepClock) =>
    Result.succeed({
      ...progress,
      timers: progress.timers.map((clock) => (clock.step === event.step ? change(clock) : clock))
    })
  switch (event._tag) {
    case "StepDone":
      return Result.succeed({
        ...progress,
        done: [...new Set([...progress.done, event.step])].sort((left, right) => left - right)
      })
    case "StepReopened":
      return Result.succeed({ ...progress, done: progress.done.filter((done) => done !== event.step) })
    case "TimerStarted": {
      if (step.timer === undefined) {
        return Result.fail(new MealPrepPartNotFound({ part: "timer" }))
      }
      const { timer } = step
      const { seconds } = timer
      return progress.timers.some((clock) => clock.step === event.step)
        ? changed((clock) =>
            standsAtStart(clock, timer) ? { ...clock, state: runningFor(clock.seconds, now) } : clock
          )
        : Result.succeed({
            ...progress,
            timers: [...progress.timers, { step: event.step, seconds, state: runningFor(seconds, now) }]
          })
    }
    case "TimerPaused":
      return changed((clock) => ({ ...clock, state: Clock.Paused.make({ secondsLeft: prepSecondsLeft(clock, now) }) }))
    case "TimerResumed":
      return changed((clock) =>
        clock.state._tag === "Running" ? clock : { ...clock, state: runningFor(clock.state.secondsLeft, now) }
      )
    case "TimerSet": {
      const { secondsLeft: left } = event
      return changed((clock) => ({
        ...clock,
        seconds: Math.max(clock.seconds, left),
        state: clock.state._tag === "Running" ? runningFor(left, now) : Clock.Paused.make({ secondsLeft: left })
      }))
    }
    case "TimerReset": {
      if (step.timer === undefined) {
        return Result.fail(new MealPrepPartNotFound({ part: "timer" }))
      }
      const { seconds } = step.timer
      return changed((clock) => ({ ...clock, seconds, state: Clock.Paused.make({ secondsLeft: seconds }) }))
    }
    case "TimerStopped":
      return Result.succeed({ ...progress, timers: progress.timers.filter((timer) => timer.step !== event.step) })
  }
}

/**
 * Clears the timers the cook sees. Each is named, so one that another device starts meanwhile goes on.
 */
export const clearingTimers = ({ timers }: PrepProgress): readonly PrepEvent[] =>
  timers.map(({ step }) => PrepEvent.cases.TimerStopped.make({ step }))

const sameActions = Schema.toEquivalence(Schema.Array(PrepAction))

/** The progress that still holds after the steps were rewritten: that of every step that reads the same. */
export const carryProgress = (
  before: readonly PrepStep[],
  after: readonly PrepStep[],
  progress: PrepProgress
): PrepProgress => {
  const taken = new Set<number>()
  const moved = new Map(
    before.flatMap((step, index) => {
      const to = after.findIndex(
        (next, position) => !taken.has(position) && next.title === step.title && sameActions(next.actions, step.actions)
      )
      if (to === -1) {
        return []
      }
      taken.add(to)
      return [[index, to] as const]
    })
  )
  const at = (step: number): readonly number[] => Option.toArray(Option.fromUndefinedOr(moved.get(step)))
  return {
    done: progress.done.flatMap(at).sort((left, right) => left - right),
    timers: progress.timers.flatMap((timer) =>
      at(timer.step).flatMap((step) => (after[step]?.timer === undefined ? [] : [{ ...timer, step }]))
    )
  }
}

/** The step to go on with: the first not done. None when only putting the food away is left. */
export const nextPrepStep = ({ content, progress }: Pick<MealPrep, "content" | "progress">): Option.Option<number> => {
  const at = content.steps.findIndex((_, index) => !progress.done.includes(index))
  return at === -1 ? Option.none() : Option.some(at)
}

/**
 * Marks the steps done that finishing the dishes `just` leaves no dish to cook for, so that going on
 * passes over them. A dish that was finished before and is cooked again keeps its own steps.
 */
export const passFinished = (
  steps: readonly PrepStep[],
  progress: PrepProgress,
  finished: readonly Pick<FinishedDish, "dish">[],
  just: readonly number[]
): PrepProgress => {
  const over = (step: PrepStep): boolean =>
    step.dishes.some((dish) => just.includes(dish)) &&
    step.dishes.every((dish) => finished.some((entry) => entry.dish === dish))
  return {
    done: steps.flatMap((step, index) => (progress.done.includes(index) || over(step) ? [index] : [])),
    timers: progress.timers.filter(({ step }) => !steps.slice(step, step + 1).some(over))
  }
}

const latest = (dates: readonly IsoDate[]): Option.Option<IsoDate> =>
  dates.reduce<Option.Option<IsoDate>>(
    (last, date) => (Option.isNone(last) || date > last.value ? Option.some(date) : last),
    Option.none()
  )

/**
 * Where a food goes when it is cooked on `cookedOn`: the first place that keeps it until the last of
 * `dates`, or the one that keeps it longest when none does.
 */
const placeFor = (food: PrepFood, cookedOn: IsoDate, dates: readonly IsoDate[]) => {
  const last = latest(dates)
  const longest = food.keeps.reduce((best, keeps) => (keeps.days > best.days ? keeps : best))
  return food.keeps.find(({ days }) => Option.isNone(last) || addDays(cookedOn, days) >= last.value) ?? longest
}

/** Why a meal does not get the food that was made for it, which then stays in the Pantry for any meal. */
export const LeftOutReason = Schema.Literals(["removed", "otherRecipe", "alreadyMade", "past"])
export type LeftOutReason = typeof LeftOutReason.Type

/** Why a planned meal cannot take a dish cooked on `cookedOn`, or none when it can. */
const standingOf = (
  prep: Pick<MealPrep, "covers">,
  slotId: MealSlotId,
  meal: PlannedMeal | undefined,
  cookedOn: IsoDate
): Option.Option<LeftOutReason> => {
  const covered = prep.covers.find((entry) => entry.slotId === slotId)
  if (meal === undefined) return Option.some("removed")
  if (covered === undefined || !Option.contains(meal.recipeId, covered.recipeId)) return Option.some("otherRecipe")
  if (meal.eaten || meal.state !== "Uncooked") return Option.some("alreadyMade")
  return meal.date < cookedOn ? Option.some("past") : Option.none()
}

/**
 * Where one food goes and until when it keeps there. It is late for the meals in `tooLateFor`, which
 * is a warning and stops nothing, and the meals in `missed` come before it is cooked.
 */
export const FoodStorage = Schema.Struct({
  dish: Schema.Int,
  food: Schema.Int,
  amount: PantryAmount,
  place: PrepPlace,
  keepsUntil: IsoDate,
  tooLateFor: Schema.Array(MealSlotId),
  missed: Schema.Array(MealSlotId)
})
export type FoodStorage = typeof FoodStorage.Type

/**
 * Where the food of every dish goes. A finished dish was cooked on its own day and went where the
 * cook put it; the others are taken to be cooked on `cookingOn`. Meals move with the plan.
 */
export const prepStorage = (
  prep: Pick<MealPrep, "content" | "covers" | "finished">,
  meals: PlannedMeals,
  cookingOn: IsoDate
): readonly FoodStorage[] =>
  prep.content.dishes.flatMap((kept, dish) => {
    const done = prep.finished.find((entry) => entry.dish === dish)
    const cookedOn = done?.cookedOn ?? cookingOn
    return kept.foods.map((food, index): FoodStorage => {
      const dated = food.meals.flatMap(({ slotId }) => {
        const meal = meals.get(slotId)
        const waits = done !== undefined || Option.isNone(standingOf(prep, slotId, meal, cookedOn))
        return meal === undefined || !waits ? [] : [{ slotId, date: meal.date }]
      })
      const missed = food.meals
        .map(({ slotId }) => slotId)
        .filter((slotId) => Option.contains(standingOf(prep, slotId, meals.get(slotId), cookedOn), "past"))
      const put = done?.stored[index]?.place
      const { days, place } =
        food.keeps.find((keeps) => keeps.place === put) ??
        placeFor(
          food,
          cookedOn,
          dated.map(({ date }) => date)
        )
      const keepsUntil = addDays(cookedOn, days)
      return {
        dish,
        food: index,
        amount: madeOf(food),
        place,
        keepsUntil,
        tooLateFor: dated.filter(({ date }) => date > keepsUntil).map(({ slotId }) => slotId),
        missed: done === undefined ? missed : []
      }
    })
  })

/** The day an unfinished MealPrep is taken to be cooked on: today once it has begun or is overdue. */
export const cookingDay = (prep: Pick<MealPrep, "cookOn" | "progress" | "finished">, today: IsoDate): IsoDate =>
  prep.cookOn < today || prep.progress.done.length > 0 || prep.progress.timers.length > 0 || prep.finished.length > 0
    ? today
    : prep.cookOn

/** What finishing a dish does, for the database to do at once. */
export interface DishFinish {
  /** Each food as it goes into the Pantry, with what every meal holds of it. */
  readonly foods: readonly {
    readonly add: PantryChange
    readonly place: PrepPlace
    readonly holds: readonly { readonly slotId: MealSlotId; readonly amount: PantryAmount }[]
  }[]
  /** The meals the dish is ready for, with the state each gets. */
  readonly ready: readonly { readonly slotId: MealSlotId; readonly state: MealState }[]
  readonly leftOut: readonly { readonly slotId: MealSlotId; readonly reason: LeftOutReason }[]
}

/** The line a cooked meal shows on how to reheat it, from the foods it gets. */
const reheatOf = (foods: readonly PrepFood[]) =>
  Option.map(
    Option.filter(
      Option.some([...new Set(foods.flatMap((food) => food.howToUse ?? []))].join(" ")),
      (text) => text !== ""
    ),
    (text) => clipText(text, 200, { measure: "utf16", ellipsis: "…" }).trim()
  )

/**
 * Finishes a dish cooked on `cookedOn`. A meal whose plan changed gets nothing: it stays as it is, and
 * its share goes into the Pantry for any meal. `places` are where the cook put foods, by position; the
 * others go where they keep long enough. Food that keeps too short a time is set aside all the same.
 */
export const finishDish = (
  prep: Pick<MealPrep, "content" | "covers">,
  dish: number,
  cookedOn: IsoDate,
  places: ReadonlyMap<number, PrepPlace>,
  meals: PlannedMeals,
  origin: RecipeOrigin
): Result.Result<DishFinish, MealPrepPartNotFound> => {
  const kept = prep.content.dishes[dish]
  if (kept === undefined) {
    return Result.fail(new MealPrepPartNotFound({ part: "dish" }))
  }
  if ([...places.keys()].some((food) => kept.foods[food] === undefined)) {
    return Result.fail(new MealPrepPartNotFound({ part: "food" }))
  }
  const standings = new Map(
    mealsOfDish(kept).map((slotId) => [slotId, standingOf(prep, slotId, meals.get(slotId), cookedOn)] as const)
  )
  const put: { readonly food: PrepFood; readonly place: PrepPlace; readonly until: IsoDate }[] = []
  for (const [index, food] of kept.foods.entries()) {
    const chosen = places.get(index)
    const dates = food.meals.flatMap(({ slotId }) => {
      const meal = meals.get(slotId)
      return meal !== undefined && Option.isNone(standings.get(slotId) ?? Option.none()) ? [meal.date] : []
    })
    const keeps =
      chosen === undefined ? placeFor(food, cookedOn, dates) : food.keeps.find(({ place }) => place === chosen)
    if (keeps === undefined) {
      return Result.fail(new MealPrepPartNotFound({ part: "place" }))
    }
    put.push({ food, place: keeps.place, until: addDays(cookedOn, keeps.days) })
  }
  const slots = [...standings].map(([slotId, reason]) => ({ slotId, reason }))
  const stateFor = (slotId: MealSlotId): Option.Option<MealState> => {
    if (kept.finishing === undefined) {
      const foods = kept.foods.filter((food) => food.meals.some((share) => share.slotId === slotId))
      return Option.some(MealState.cases.Cooked.make({ reheat: reheatOf(foods), origin }))
    }
    const { finishing: steps } = kept
    return Option.map(Option.fromUndefinedOr(prep.covers.find((meal) => meal.slotId === slotId)), ({ revisionId }) =>
      MealState.cases.Prepped.make({ steps, revisionId, origin })
    )
  }
  const ready = slots.flatMap(({ reason, slotId }) =>
    Option.isSome(reason) ? [] : Option.toArray(Option.map(stateFor(slotId), (state) => ({ slotId, state })))
  )
  return Result.succeed({
    foods: put.map(({ food, place, until }) => ({
      add: PantryChange.cases.Add.make({
        name: food.name,
        place,
        stock: PantryStockInput.cases.Measured.make({ amount: madeOf(food) }),
        homeMade: {
          description: kept.doneAhead ?? kept.name,
          madeOn: cookedOn,
          bestBefore: until,
          ...(food.howToUse === undefined ? {} : { howToUse: food.howToUse }),
          ...(Option.isNone(kept.recipeId) ? {} : { recipeId: kept.recipeId.value })
        }
      }),
      place,
      holds: food.meals
        .filter(({ slotId }) => ready.some((meal) => meal.slotId === slotId))
        .map(({ quantity, slotId }) => ({ slotId, amount: amountOf(inThousandths(quantity), food.unit) }))
    })),
    ready,
    leftOut: slots.flatMap(({ reason, slotId }) =>
      Option.toArray(Option.map(reason, (why) => ({ slotId, reason: why })))
    )
  })
}

/** Whether every dish is finished. */
export const allFinished = (content: MealPrepContent, finished: readonly FinishedDish[]): boolean =>
  content.dishes.every((_, dish) => finished.some((entry) => entry.dish === dish))
