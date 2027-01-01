import { useRouterState } from "@tanstack/react-router"
import { useSyncExternalStore } from "react"
import { isImmersive } from "./tabs.ts"

const textInputs: ReadonlySet<string> = new Set(["text", "search", "email", "url", "tel", "number", "password"])

const isTyping = (element: Element | null): boolean =>
  element instanceof HTMLTextAreaElement ||
  (element instanceof HTMLInputElement && textInputs.has(element.type)) ||
  (element instanceof HTMLElement && element.isContentEditable)

// Every sheet and dialog is modal, and drawn as a child of the body (packages/ui Sheet).
const overlayOpen = (): boolean => document.querySelector('[aria-modal="true"]') !== null

const occupied = (): boolean => overlayOpen() || isTyping(document.activeElement)

const subscribe = (changed: () => void) => {
  // Focus passes through nothing on its way between two fields, so leaving is read a moment later.
  let leaving: number | undefined
  const left = () => {
    leaving = window.setTimeout(changed, 0)
  }
  document.addEventListener("focusin", changed)
  document.addEventListener("focusout", left)
  const overlays = new MutationObserver(changed)
  overlays.observe(document.body, { childList: true })
  return () => {
    window.clearTimeout(leaving)
    document.removeEventListener("focusin", changed)
    document.removeEventListener("focusout", left)
    overlays.disconnect()
  }
}

/**
 * Whether something may be put in front of the Member unasked: the chef is not replying, nobody is
 * cooking or typing, and no sheet or dialog is open.
 */
export const useQuietMoment = (replying: boolean): boolean => {
  const immersive = useRouterState({ select: (state) => isImmersive(state.location.pathname) })
  const busy = useSyncExternalStore(subscribe, occupied)
  return !replying && !immersive && !busy
}
