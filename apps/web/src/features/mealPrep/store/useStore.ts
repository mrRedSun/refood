import type { LeftOutMeal, MealPrepView, PrepPlace } from "@refood/domain"
import { useNavigate } from "@tanstack/react-router"
import { useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { withApi } from "../../../api/WebApi.ts"
import { useNotices } from "../../../app/Notices.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { usePantryStore } from "../../pantry/PantryStore.tsx"
import { useShoppingStore } from "../../plan/ShoppingListStore.tsx"
import { useChangeNotice } from "../../undo/useChangeNotice.ts"
import { finishWith, placeIn, putAway, storeRows, togglePlaced, type StoreRow } from "../model/storing.ts"
import { usePrepState, usePrepStore } from "../PrepProvider.tsx"
import { useToday } from "../useToday.ts"

const places = ["fridge", "freezer", "pantry"] as const satisfies readonly PrepPlace[]

/** Putting the food away, for every size of the screen. `onFinishing`: the end that comes is this screen's own doing, or no longer. */
export const useStore = (view: MealPrepView, onFinishing: (on: boolean) => void) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const store = usePrepStore()
  const { placed } = usePrepState()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const call = useCall()
  const navigate = useNavigate()
  const pantry = usePantryStore()
  const shopping = useShoppingStore()
  const today = useToday()
  const [touched, setTouched] = useState<string | undefined>(undefined)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  const { mealPrep } = view
  const rows = storeRows(view, placed, today)
  const { left } = putAway(rows)
  const keyOf = ({ dish, index }: StoreRow): string => `${String(dish)}:${String(index)}`

  const said = (leftOut: readonly LeftOutMeal[]): string => {
    const lines = leftOut.map(({ dish, reason }) => words.leftOut[reason](mealPrep.content.dishes[dish]?.name ?? ""))
    return [left.length === 0 ? words.finished : words.endedEarly, ...new Set(lines)].join(" ")
  }

  const finish = () => {
    setAsking(false)
    setBusy(true)
    onFinishing(true)
    void call(withApi((api) => api.finishDishes(mealPrep.id, finishWith(mealPrep.revisionId, rows)))).then(
      (outcome) => {
        if (outcome._tag === "Interrupted") return
        if (outcome._tag === "Err") {
          onFinishing(false)
          setBusy(false)
          store.refresh()
          notify(outcome.error._tag === "PantryFull" ? words.pantryFull : words.finishFailed)
          return
        }
        const { checkpointId, leftOut } = outcome.value
        void navigate({ to: "/plan" }).then(() => {
          store.leave()
        })
        pantry.refreshIfRead()
        shopping.refreshIfRead()
        changed(said(leftOut), checkpointId, () => undefined)
      }
    )
  }

  return {
    shelves: places.flatMap((place) => {
      const there = rows.filter((row) => row.place === place)
      return there.length === 0 ? [] : [{ place, rows: there }]
    }),
    total: rows.length,
    done: rows.filter((row) => row.placed).length,
    left,
    hasContainers: rows.some(({ food }) => food.containers?.apart !== undefined),
    keyOf,
    /** Only the row last touched offers another place. */
    isTouched: (row: StoreRow) => touched === keyOf(row),
    tap: (row: StoreRow) => {
      setTouched(keyOf(row))
      store.place((all) => togglePlaced(all, row))
    },
    move: (row: StoreRow, place: PrepPlace) => {
      store.place((all) => placeIn(all, row, place))
    },
    busy,
    asking,
    setAsking,
    finish,
    /** Food not put away is named first. */
    askFinish: () => {
      if (left.length === 0) finish()
      else setAsking(true)
    }
  }
}

export type Shelves = ReturnType<typeof useStore>
