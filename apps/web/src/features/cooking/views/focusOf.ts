import type { KeyPress } from "../model/keys.ts"

/** Where a key was pressed, as the keys of a cooking screen care. */
export const focusOf = (target: EventTarget | null): KeyPress["focus"] => {
  if (!(target instanceof Element)) return "page"
  if (target.closest('[role="dialog"]') !== null) return "dialog"
  if (target.closest("input, textarea, select") !== null) return "field"
  return target.closest("button, a") !== null ? "control" : "page"
}
