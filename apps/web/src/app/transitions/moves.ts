import { hasOwnDock, isImmersive, tabFromPath, tabs } from "../tabs.ts"

/** How one screen gives way to another; each is a View Transition type that `transitions.css` draws. */
export type Move = "open" | "close" | "tab-next" | "tab-prev" | "forward" | "back" | "thread"

export interface Place {
  readonly pathname: string
  readonly search: { readonly thread?: unknown }
}

/** A page of the app, the depth of which decides the direction: a list, a Recipe's page, Cooking Mode. */
const depth = (pathname: string): 0 | 1 | 2 => {
  if (isImmersive(pathname)) return 2
  return hasOwnDock(pathname) ? 1 : 0
}

/**
 * The move between two places, or none where the screen stays the same one: a search, a redirect, a
 * filter, or one Recipe's page giving way to another.
 */
export const moveBetween = (from: Place, to: Place): Move | undefined => {
  if (from.pathname === "/" || to.pathname === "/") return undefined
  const [left, entered] = [depth(from.pathname), depth(to.pathname)]
  if (entered === 2 || left === 2) {
    if (entered === left) return undefined
    return entered > left ? "forward" : "back"
  }
  if (entered !== left) return entered > left ? "open" : "close"
  if (entered === 1) return undefined
  const [before, after] = [tabs.indexOf(tabFromPath(from.pathname)), tabs.indexOf(tabFromPath(to.pathname))]
  if (before !== after) return after > before ? "tab-next" : "tab-prev"
  const [was, is] = [from.search.thread, to.search.thread]
  return was !== undefined && is !== undefined && was !== is ? "thread" : undefined
}
