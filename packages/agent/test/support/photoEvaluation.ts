import { Option } from "effect"
import type { PantryPhotoProposal, SeenFood } from "@refood/domain"

// What a proposal from a photo got right, missed and made up, against what the photo holds.

/** One food as the words its name may start with, in either language. */
export type Food = readonly [string, ...string[]]

export interface PhotoTruth {
  /** Food plain enough in the photo that leaving it out is a miss. */
  readonly clear: readonly Food[]
  /** Food that is in the photo but small, hidden or hard to name: neither missed nor made up. */
  readonly also: readonly Food[]
}

const startsAWord = (name: string, stem: string): boolean => {
  const at = name.indexOf(stem)
  if (at < 0) return false
  return at === 0 || !/\p{L}/u.test(name.charAt(at - 1)) || startsAWord(name.slice(at + 1), stem)
}

const names = (food: Food, seen: SeenFood) => food.some((stem) => startsAWord(seen.name.toLowerCase(), stem))

export interface PhotoScore {
  readonly proposed: readonly SeenFood[]
  /** The first word of each clear food no line names. */
  readonly missed: readonly string[]
  /** Lines that name nothing in the photo. A person has the last word: the words are only a guide. */
  readonly invented: readonly SeenFood[]
}

export const scorePhoto = (truth: PhotoTruth, proposal: Option.Option<PantryPhotoProposal>): PhotoScore => {
  const proposed = Option.match(proposal, { onNone: () => [], onSome: ({ foods }) => foods })
  const known = [...truth.clear, ...truth.also]
  return {
    proposed,
    missed: truth.clear.filter((food) => !proposed.some((seen) => names(food, seen))).map(([first]) => first),
    invented: proposed.filter((seen) => !known.some((food) => names(food, seen)))
  }
}
