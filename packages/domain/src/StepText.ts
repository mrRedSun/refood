import type { RecipeStep } from "./Recipe.ts"

// A step's sentence names an ingredient as `{{n|words}}`: `n` is the position in the step's own
// `uses` and `words` is the ingredient as it stands in the sentence, in the form that reads well
// after an amount. The amount itself is never in the sentence, so it cannot contradict the Recipe's
// ingredient list, and it follows the servings.

/** A piece of a step's sentence: plain text, or the place where one of its uses is named. */
export type StepPart =
  | { readonly _tag: "Text"; readonly text: string }
  | { readonly _tag: "Use"; readonly use: number; readonly words: string }

/** A well-formed reference. The words hold no braces, so a reference never holds another. */
const reference = /\{\{(\d+)\|([^{}]*)\}\}/gu

/** A trace of a reference that was not written correctly. A single brace in a sentence is not one. */
const broken = /\{\{|\}\}|\{\d+\|/u

/** The text a reader gets for what is left between references: its words, without any of the marks. */
const readable = (text: string): string =>
  broken.test(text) ? text.replace(/\{+\s*\d*\s*\|/gu, "").replace(/[{}]/gu, "") : text

/**
 * The parts of a step's sentence, in order, with no two Text parts side by side and none empty.
 *
 * A reference that is malformed, names no use of the step, or has blank words becomes text with its
 * words, so braces never reach a reader. Text around a reference is kept exactly.
 */
export const stepParts = (step: RecipeStep): readonly StepPart[] => {
  const uses = step.uses?.length ?? 0
  const parts: StepPart[] = []
  let text = ""
  let end = 0
  const flush = (): void => {
    const shown = readable(text)
    if (shown !== "") {
      parts.push({ _tag: "Text", text: shown })
    }
    text = ""
  }
  for (const match of step.text.matchAll(reference)) {
    const [whole, position = "", words = ""] = match
    text += step.text.slice(end, match.index)
    end = match.index + whole.length
    const use = Number(position)
    if (use < uses && words.trim() !== "") {
      // Braces doubled around a reference belong to it.
      text = text.replace(/\{+$/u, "")
      flush()
      parts.push({ _tag: "Use", use, words })
      end += /^\}*/u.exec(step.text.slice(end))?.[0].length ?? 0
    } else {
      text += words
    }
  }
  text += step.text.slice(end)
  flush()
  return parts
}
