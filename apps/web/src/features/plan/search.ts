import { MealSlotId, MemberId } from "@refood/domain"
import { Option, Schema } from "effect"
import type { Week } from "../../api/planApi.ts"
import { parseWeek } from "./model/week.ts"

/** The week shown, whether the shopping list is open and whose week it is, all part of the URL. */
export interface PlanSearch {
  readonly week?: Week
  readonly view?: "shopping"
  /** One Member's week; left out, the whole Household's. */
  readonly for?: MemberId
  /** A prepped meal of the week whose finishing guide is open. */
  readonly finish?: MealSlotId
}

const parseMember = Schema.decodeUnknownOption(MemberId)
const parseSlot = Schema.decodeUnknownOption(MealSlotId)

export const planSearch = (search: Readonly<Record<string, unknown>>): PlanSearch => ({
  ...Option.match(parseWeek(search["week"]), { onNone: () => ({}), onSome: (week) => ({ week }) }),
  ...(search["view"] === "shopping" ? { view: "shopping" as const } : {}),
  ...Option.match(parseMember(search["for"]), { onNone: () => ({}), onSome: (person) => ({ for: person }) }),
  ...Option.match(parseSlot(search["finish"]), { onNone: () => ({}), onSome: (finish) => ({ finish }) })
})
