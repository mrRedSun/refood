import { useLayout, useMediaQuery } from "../../app/layout.tsx"

/** A phone in the hand, a tablet upright on the counter, or a window wider than it is tall. */
export type Shape = "phone" | "upright" | "wide"

export const useShape = (): Shape => {
  const layout = useLayout()
  const upright = useMediaQuery("(min-width: 44rem)")
  return layout === "desktop" ? "wide" : upright ? "upright" : "phone"
}
