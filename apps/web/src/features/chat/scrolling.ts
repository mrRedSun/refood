// The arithmetic of the movement to the newest message, and of when its button shows. Pure.

/** How long the movement takes, from any distance. */
export const travelMs = 400

/** From farther than the visible height the movement starts nearer, instead of racing through it all. */
export const travelDistance = (top: number, end: number, visible: number): number =>
  Math.max(0, Math.min(end - top, visible))

/** What is left of `distance` after `elapsed` milliseconds: fast at first, slowing into the end. */
export const remaining = (distance: number, elapsed: number): number =>
  distance * (1 - Math.min(1, Math.max(0, elapsed / travelMs))) ** 3

/** The end counts as near this close to it, at most. */
const nearPixels = 64

/**
 * How far past the scroller's bottom edge the end of the conversation may be before the button shows,
 * and how close it must come back for it to hide: two distances, so it does not flicker. `inset` is
 * what the composer and what is under it take from the bottom of a scroller `height` high.
 */
export const watchMargins = (height: number, inset: number): { readonly show: number; readonly hide: number } => {
  const visible = Math.max(0, height - inset)
  return {
    show: Math.round(visible / 3 - inset),
    hide: Math.round(Math.min(nearPixels, visible / 10) - inset)
  }
}

/**
 * Whether the composer, now `grown` pixels taller, has grown over an end that was in view, so that
 * the view has to stay with it. A reader who is anywhere higher is left where they are.
 */
export const grewOverEnd = (top: number, end: number, grown: number): boolean => grown > 0 && end - top - grown <= 2

/** Whether a key takes the reader back up the page. */
export const scrollsBack = (key: string, shift: boolean): boolean =>
  key === "ArrowUp" || key === "PageUp" || key === "Home" || (shift && (key === " " || key === "Tab"))
