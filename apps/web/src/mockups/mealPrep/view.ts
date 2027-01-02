import { useMediaQuery } from "../../app/layout.tsx"

/** The three compositions of the mock-ups: a phone, a tablet held upright, and a wide screen. */
export type Shape = "phone" | "upright" | "wide"

export const useShape = (): Shape => {
  const wide = useMediaQuery("(min-width: 64rem)")
  const upright = useMediaQuery("(min-width: 44rem)")
  return wide ? "wide" : upright ? "upright" : "phone"
}

export const screens = ["overview", "cook", "store", "plan", "finish", "pantry"] as const
export type Screen = (typeof screens)[number]

export interface Go {
  readonly to: (screen: Screen) => void
}
