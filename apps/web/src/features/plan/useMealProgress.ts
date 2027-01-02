import type { IsoDate, MealPrepId, MealSlot } from "@refood/domain"
import { Option } from "effect"
import { useEffect } from "react"
import type { Week } from "../../api/planApi.ts"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { madeAheadBy, sessionsOf } from "../mealPrep/model/cookingAhead.ts"
import { usePantryStore } from "../pantry/PantryStore.tsx"
import { saysStates, thawOf, type Standing, type Thaw } from "./progress.ts"
import { standingOf } from "./model/week.ts"

/** What a dish's card says of how far it has come. */
export interface MealProgress {
  readonly standing: Standing
  readonly showState: boolean
  readonly thaw: Option.Option<Thaw>
  /** The meal prep that makes this meal ahead, with its day and its part of that day. */
  readonly madeAhead: Option.Option<{
    readonly mealPrepId: MealPrepId
    readonly cookOn: IsoDate
    readonly part: number | undefined
  }>
}

/** `MealProgress` for each dish of one week. The Pantry is read only when food is set aside for one. */
export const useMealProgress = (week: Week, slots: readonly MealSlot[]) => {
  const { state, refresh } = usePantryStore()
  const setAside = slots.some((slot) => slot.reserved.length > 0)
  useEffect(() => {
    if (setAside) refresh()
  }, [setAside, refresh])
  const items = state.items._tag === "Ready" ? state.items.value : []
  const frozen = new Set(items.filter((item) => item.place === "freezer").map((item) => item.id))
  const showState = saysStates(slots)
  const { state: preps } = useRemote(calls.activeMealPreps)
  const makers = madeAheadBy(preps._tag === "Ready" ? sessionsOf(preps.value, week) : [])
  const now = new Date()
  return (slot: MealSlot): MealProgress => ({
    standing: standingOf(week, slot.day, now),
    showState,
    thaw: thawOf(slot, frozen, week, now),
    madeAhead: Option.map(Option.fromUndefinedOr(makers.get(slot.id)), ({ prep, part }) => ({
      mealPrepId: prep.id,
      cookOn: prep.cookOn,
      part: part?.number
    }))
  })
}
