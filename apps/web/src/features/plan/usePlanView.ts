import type { MemberId } from "@refood/domain"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { addWeeks, weekOf } from "./model/week.ts"

/** Which week is shown and what of it, as the URL holds it. */
export const usePlanView = () => {
  const navigate = useNavigate()
  const search = useSearch({ from: "/plan" })
  const thisWeek = weekOf(new Date())
  const week = search.week ?? thisWeek
  const view: "meals" | "shopping" = search.view === "shopping" ? "shopping" : "meals"
  const [copying, setCopying] = useState(false)
  // Bumped to load a week again after something outside it changed it.
  const [revision, setRevision] = useState(0)

  const person = search.for
  const show = (next: Week, nextView: "meals" | "shopping", nextPerson: MemberId | undefined = person) => {
    void navigate({
      to: "/plan",
      search: {
        ...(next === thisWeek ? {} : { week: next }),
        ...(nextView === "shopping" ? { view: "shopping" as const } : {}),
        ...(nextPerson === undefined ? {} : { for: nextPerson })
      }
    })
  }

  return {
    week,
    thisWeek,
    view,
    show,
    /** Whose week is shown: one Member's, or the whole Household's. */
    person,
    setPerson: (next: MemberId | undefined) => {
      show(week, view, next)
    },
    previous: () => {
      show(addWeeks(week, -1), view)
    },
    next: () => {
      show(addWeeks(week, 1), view)
    },
    copying,
    setCopying,
    copied: (target: Week) => {
      setRevision((current) => current + 1)
      show(target, "meals")
    },
    /** Names one loading of one week, so no other week's meals ever show. */
    key: `${week}:${String(revision)}`
  }
}

export type PlanView = ReturnType<typeof usePlanView>
