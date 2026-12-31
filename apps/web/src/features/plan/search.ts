import { Option } from "effect"
import type { Week } from "../../api/planContract.ts"
import { parseWeek } from "./week.ts"

/** The week shown and whether the shopping list is open, both part of the URL. */
export interface PlanSearch {
  readonly week?: Week
  readonly view?: "shopping"
}

export const planSearch = (search: Readonly<Record<string, unknown>>): PlanSearch => ({
  ...Option.match(parseWeek(search["week"]), { onNone: () => ({}), onSome: (week) => ({ week }) }),
  ...(search["view"] === "shopping" ? { view: "shopping" as const } : {})
})
