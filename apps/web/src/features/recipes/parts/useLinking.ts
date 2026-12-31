import { Option } from "effect"
import { useId, useReducer, type KeyboardEvent, type PointerEvent } from "react"
import { activeTarget, linkingReducer, sameTarget, unlinked, type Target } from "../model/linking.ts"

/** The linking of one Recipe on screen, with the handlers its ingredients and steps share. */
export const useLinking = (fallback: Option.Option<Target> = Option.none()) => {
  const [state, dispatch] = useReducer(linkingReducer, unlinked)
  /** Prefixes the ids of this Recipe's parts, since a thread can show the same one twice. */
  const scope = useId()

  const point = (target: Target) => {
    dispatch({ _tag: "Pointed", target })
  }
  const leave = () => {
    dispatch({ _tag: "Left" })
  }
  const toggle = (target: Target) => {
    dispatch({ _tag: "Toggled", target })
  }
  const escape = (event: KeyboardEvent) => {
    if (event.key === "Escape" && (Option.isSome(state.pinned) || Option.isSome(state.pointed))) {
      // Only the highlight closes, not the sheet or the mode around it.
      event.stopPropagation()
      dispatch({ _tag: "Cleared" })
    }
  }
  /** A finger has no hover: its tap arrives as a click. */
  const mouse = (act: () => void) => (event: PointerEvent) => {
    if (event.pointerType === "mouse") act()
  }

  return {
    scope,
    active: Option.orElse(activeTarget(state), () => fallback),
    isPinned: (target: Target) => Option.exists(state.pinned, (pinned) => sameTarget(pinned, target)),
    /** Pointed at and not pinned, so its details float instead of taking room. */
    isPeeked: (target: Target) =>
      Option.exists(state.pointed, (pointed) => sameTarget(pointed, target)) &&
      !Option.exists(state.pinned, (pinned) => sameTarget(pinned, target)),
    point,
    leave,
    toggle,
    escape,
    mouse,
    /** For the control that stands for `target`. `back` is what the pointer returns to on leaving. */
    control: (target: Target, back?: Target) => {
      const release = () => {
        if (back === undefined) leave()
        else point(back)
      }
      return {
        onPointerEnter: mouse(() => {
          point(target)
        }),
        onPointerLeave: mouse(release),
        onFocus: () => {
          point(target)
        },
        onBlur: leave,
        onKeyDown: escape,
        onClick: () => {
          toggle(target)
        }
      }
    }
  }
}

export type LinkingControls = ReturnType<typeof useLinking>

export const stepId = (scope: string, position: number): string => `${scope}-step-${String(position)}`
