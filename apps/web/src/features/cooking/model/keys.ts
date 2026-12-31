/** What a key does in Guided Cooking Mode on a keyboard. */
export type CookingKey = "previous" | "next" | "timer"

export interface KeyPress {
  readonly key: string
  /** A modifier is held, so the press belongs to the browser or the system. */
  readonly modified: boolean
  /** Where the focus is: in a field, on a control that Space presses, inside a dialog, or elsewhere. */
  readonly focus: "field" | "control" | "dialog" | "page"
}

/** Arrows turn the steps and Space runs the step's timer, unless the focused element uses them. */
export const cookingKey = ({ key, modified, focus }: KeyPress): CookingKey | "none" => {
  if (modified || focus === "field" || focus === "dialog") return "none"
  if (key === "ArrowLeft") return "previous"
  if (key === "ArrowRight") return "next"
  return key === " " && focus === "page" ? "timer" : "none"
}
