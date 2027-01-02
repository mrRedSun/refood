import type { MealPrepId, MealPrepView } from "@refood/domain"
import { Option } from "effect"
import { useLayoutEffect, useState } from "react"
import { useLatest } from "@refood/ui"
import { usePrepState, usePrepStore, useShown } from "./PrepProvider.tsx"
import type { PrepError } from "./prepStore.ts"

export type Followed =
  | { readonly _tag: "Opening" }
  | { readonly _tag: "Failed"; readonly error: PrepError }
  | { readonly _tag: "Ready"; readonly view: MealPrepView }

/**
 * The MealPrep `id`, cooked on this device while its screen is open. `onGone`: it was ended or removed,
 * here or on another device.
 */
export const useFollowed = (id: MealPrepId, onGone: () => void): Followed => {
  const store = usePrepStore()
  const { following } = usePrepState()
  const shown = useShown(following)
  const gone = useLatest(onGone)
  // Leaving empties the store before the screen is off; what was on it stays until then.
  const [held, setHeld] = useState<MealPrepView | undefined>(undefined)
  if (Option.isSome(shown) && shown.value.mealPrep.id === id && shown.value !== held) setHeld(shown.value)

  useLayoutEffect(() => {
    store.open(id)
    const stop = store.subscribe(() => {
      if (store.current().following._tag === "None") gone.current()
    })
    return () => {
      stop()
      store.rest()
    }
  }, [store, id, gone])

  if (following._tag === "Failed" && following.id === id) return { _tag: "Failed", error: following.error }
  return held?.mealPrep.id === id ? { _tag: "Ready", view: held } : { _tag: "Opening" }
}
