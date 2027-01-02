// The timers of the cooking in progress, as the server announces them with the app closed. Pure.
import { Option } from "effect"
import { heldWhile, type Place } from "../../timerReports/model/places.ts"
import { cookPage } from "../cookPage.ts"
import type { Dish, InProgress } from "./kitchen.ts"

/** The cooking screen of the dish, as a path. */
const pathOf = (dish: Dish): string => {
  const { params, search } = cookPage(dish)
  const query = new URLSearchParams(Object.entries(search).map(([name, value]) => [name, String(value)]))
  return `/recipes/${params.recipeId}/cook?${query.toString()}`
}

export const heldByCooking = (cooking: Option.Option<InProgress>): Place => ({
  _tag: "Own",
  rings: true,
  timers: Option.match(cooking, {
    onNone: () => [],
    onSome: ({ dish, session }) =>
      Object.values(session.timers).flatMap(({ id, state, step }) =>
        heldWhile(state, {
          key: `${dish.recipeId}:${id}`,
          cue: dish.cues[step] ?? "",
          dish: dish.title,
          path: pathOf(dish)
        })
      )
  })
})
