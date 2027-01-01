import { sameFoodWord } from "./FoodWords.ts"
import { pantryNameKey } from "./Pantry.ts"

// Whether a Member's own words speak of a food. It is what stands between a model and a food it was
// never told about, so it leans towards saying no.

/** Words long enough to count that still say nothing of which food is meant. */
const filler = new Set([
  "the",
  "and",
  "with",
  "for",
  "all",
  "any",
  "some",
  "для",
  "без",
  "або",
  "всі",
  "вся",
  "все",
  "всю"
])

/** The words that can stand for a food: no numbers, and nothing shorter than "сік". */
const wordsIn = (text: string): readonly string[] =>
  pantryNameKey(text)
    .split(/[^\p{L}\p{M}'-]+/u)
    .filter((word) => word.length >= 3 && !filler.has(word))

/** Up to this many words, one of them is enough to name a food; a longer name needs half. */
const longestShortName = 3

/**
 * Whether `text` names the food called `name`: a word of the name, in any of its forms, is in the
 * text. A word of the text that already stands for one of `taken` does not count again, so that a
 * word two names share, such as "frozen", cannot name the second.
 */
export const namesFood = (text: string, name: string, taken: readonly string[] = []): boolean => {
  const free = [...wordsIn(text)]
  for (const word of taken.flatMap(wordsIn)) {
    const at = free.findIndex((said) => sameFoodWord(said, word))
    if (at !== -1) {
      free.splice(at, 1)
    }
  }
  const words = wordsIn(name)
  const found = words.filter((word) => free.some((said) => sameFoodWord(said, word)))
  return found.length >= (words.length > longestShortName ? Math.ceil(words.length / 2) : 1)
}
