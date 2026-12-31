import { Option } from "effect"
import { useId, useReducer, type KeyboardEvent, type PointerEvent } from "react"
import { chosenIngredient, linkingReducer, unlinked } from "../model/linking.ts"

/** The chosen ingredient of one Recipe on screen, with the handlers its list and steps share. */
export const useChosen = () => {
  const [state, dispatch] = useReducer(linkingReducer, unlinked)
  /** Prefixes the ids of this Recipe's parts. */
  const scope = useId()

  /** A finger has no hover: its tap arrives as a click. */
  const mouse = (act: () => void) => (event: PointerEvent) => {
    if (event.pointerType === "mouse") act()
  }
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && (Option.isSome(state.pinned) || Option.isSome(state.pointed))) {
      // Only the mark goes, not the sheet or the mode around it.
      event.stopPropagation()
      dispatch({ _tag: "Cleared" })
    }
  }
  const leave = () => {
    dispatch({ _tag: "Left" })
  }

  return {
    scope,
    chosen: chosenIngredient(state),
    isChosen: (index: number) => Option.contains(chosenIngredient(state), index),
    isPinned: (index: number) => Option.contains(state.pinned, index),
    /** For a control that stands for the ingredient at `index`. */
    control: (index: number) => {
      const point = () => {
        dispatch({ _tag: "Pointed", index })
      }
      return {
        onPointerEnter: mouse(point),
        onPointerLeave: mouse(leave),
        onFocus: point,
        onBlur: leave,
        onKeyDown: escape,
        onClick: () => {
          dispatch({ _tag: "Toggled", index })
        }
      }
    }
  }
}

export type Chosen = ReturnType<typeof useChosen>

export const stepId = (scope: string, position: number): string => `${scope}-step-${String(position)}`
