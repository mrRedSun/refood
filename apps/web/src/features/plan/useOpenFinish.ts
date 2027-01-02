import type { MealSlotId } from "@refood/domain"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { Struct } from "effect"

/** Opens a prepped meal's finishing guide over the plan, and closes it; the URL holds which one. */
export const useOpenFinish = () => {
  const navigate = useNavigate()
  const search = useSearch({ from: "/plan" })
  return {
    finishing: search.finish,
    open: (finish: MealSlotId) => {
      void navigate({ to: "/plan", search: { ...search, finish } })
    },
    close: () => {
      void navigate({ to: "/plan", search: Struct.omit(search, ["finish"]), replace: true })
    }
  }
}
