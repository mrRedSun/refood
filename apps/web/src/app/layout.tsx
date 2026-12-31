import { OverlayLayout } from "@refood/ui"
import { createContext, use, useCallback, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react"

/**
 * Which composition is on screen. This file alone decides it: a phone and a desktop are two
 * arrangements of the same parts, not one arrangement stretched.
 */
export type Layout = "phone" | "desktop"

export const desktopQuery = "(min-width: 64rem)"
/** A desktop with room for a side panel that stays open. */
export const roomyQuery = "(min-width: 80rem)"
/** A desktop with room for two side panels. */
const vastQuery = "(min-width: 112rem)"

const matches = (query: string): boolean =>
  typeof window.matchMedia === "function" ? window.matchMedia(query).matches : false

export const useMediaQuery = (query: string): boolean => {
  const subscribe = useCallback(
    (changed: () => void) => {
      if (typeof window.matchMedia !== "function") return () => undefined
      const list = window.matchMedia(query)
      list.addEventListener("change", changed)
      return () => {
        list.removeEventListener("change", changed)
      }
    },
    [query]
  )
  return useSyncExternalStore(
    subscribe,
    () => matches(query),
    () => false
  )
}

export const useRoomy = (): boolean => useMediaQuery(roomyQuery)
export const useVast = (): boolean => useMediaQuery(vastQuery)

const LayoutContext = createContext<Layout>("phone")

export const useLayout = (): Layout => use(LayoutContext)

/**
 * Provides the layout, turns bottom sheets into dialogs and side panels on a desktop, and makes
 * controls compact where the pointer is a mouse. A wide touch screen keeps 44px targets.
 */
export const LayoutProvider = ({ children }: { readonly children: ReactNode }) => {
  const layout: Layout = useMediaQuery(desktopQuery) ? "desktop" : "phone"
  const mouse = useMediaQuery("(pointer: fine)")
  const compact = layout === "desktop" && mouse
  useLayoutEffect(() => {
    if (!compact) return
    document.documentElement.dataset["density"] = "compact"
    return () => {
      delete document.documentElement.dataset["density"]
    }
  }, [compact])
  return (
    <LayoutContext value={layout}>
      <OverlayLayout value={layout === "desktop" ? "desktop" : "sheet"}>{children}</OverlayLayout>
    </LayoutContext>
  )
}
