import type { Transition } from "motion/react"

/**
 * Spring presets. Each one explains a change of state or place; none is decoration.
 * Under reduced motion every preset becomes `reducedTransition`.
 */
export const springs = {
  /** Presses, toggles, the tab indicator: quick and settled, no overshoot to speak of. */
  snappy: { type: "spring", stiffness: 520, damping: 38, mass: 0.9 },
  /** Content that enters: chat messages, toasts, list rows. */
  gentle: { type: "spring", stiffness: 300, damping: 30, mass: 1 },
  /** A bottom sheet rising or following the finger back into place. */
  sheet: { type: "spring", stiffness: 380, damping: 38, mass: 1 },
  /** Shared-layout moves such as the segmented control's highlight. */
  layout: { type: "spring", stiffness: 460, damping: 36, mass: 1 }
} as const satisfies Record<string, Transition>

export type SpringName = keyof typeof springs

/** What every spring becomes when the Member asks for less motion: a short fade or an instant change. */
export const reducedTransition = { duration: 0.12, ease: "easeOut" } as const satisfies Transition
