import type { Heat } from "@refood/domain"
import type { Dictionary } from "../../../i18n/dictionary.ts"

/** A step's heat in words: the hob's level, or the oven or air fryer with its temperature. */
export const heatText = (words: Dictionary["kitchen"]["history"], heat: Heat): string =>
  heat._tag === "Hob"
    ? words.hob[heat.level]
    : heat.appliance === "airFryer"
      ? words.airFryer(heat.celsius)
      : words.oven(heat.celsius)
