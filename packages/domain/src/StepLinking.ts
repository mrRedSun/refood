import { Option } from "effect"
import { type Amount, toBase, type Unit } from "./Quantity.ts"
import type { RecipeContent, RecipeStep } from "./Recipe.ts"
import { ingredientKey } from "./Shopping.ts"
import { stepParts, stepReference, stepWords } from "./StepText.ts"

// A model names an ingredient in a step's sentence far more reliably than it counts the step's uses,
// so it may write `{{name|words}}`. This turns what a writer wrote into the stored form. Nothing here
// refuses a Recipe: what cannot be settled reads as its words.

/** A name without what is said about it: "eggs (large)" and "onion, diced". */
const bare = (name: string): string => ingredientKey(name.replace(/\([^)]*\)/gu, "").split(",")[0] ?? name)

const only = <A>(found: readonly A[]): Option.Option<A> =>
  found.length === 1 ? Option.fromUndefinedOr(found[0]) : Option.none()

/** The position of the ingredient a name means, when only one can be meant. */
export const ingredientPosition = (names: readonly string[], used: string): Option.Option<number> => {
  const exact = names.findIndex((name) => ingredientKey(name) === ingredientKey(used))
  return exact !== -1
    ? Option.some(exact)
    : only(names.flatMap((name, index) => (bare(name) === bare(used) ? [index] : [])))
}

const wordsOf = (text: string): readonly string[] => ingredientKey(text).match(/[\p{L}'’ʼ-]+/gu) ?? []

/** Whether two words differ in their ending alone, as the cases and plurals of one word do. */
const sameWord = (left: string, right: string): boolean => {
  let shared = 0
  while (shared < left.length && left[shared] === right[shared]) {
    shared += 1
  }
  const longest = Math.max(left.length, right.length)
  // A long Ukrainian adjective changes three letters between cases ("вершкове", "вершкового").
  const ending = longest >= 8 ? 3 : 2
  return shared >= longest - ending && shared >= Math.min(3, left.length, right.length)
}

const articles = new Set(["of", "the"])

/** How many words at the start of `words` are words of `name`, and where in `words` they end. */
const leading = (words: readonly string[], name: string): { readonly count: number; readonly length: number } => {
  const left = [...wordsOf(name)]
  let count = 0
  let length = 0
  for (const [index, word] of words.entries()) {
    if (articles.has(word)) {
      continue
    }
    const at = left.findIndex((part) => sameWord(part, word))
    if (at === -1) {
      break
    }
    left.splice(at, 1)
    count += 1
    length = index + 1
  }
  return { count, length }
}

/**
 * The ingredient whose name the words start with: the one with most of them, and of those the one
 * whose name they cover most. None when two are as likely.
 */
const startsWithName = (
  words: readonly string[],
  names: readonly string[]
): Option.Option<{ readonly position: number; readonly length: number }> => {
  const found = names.flatMap((name, position) => {
    const { count, length } = leading(words, name)
    return count === 0 ? [] : [{ position, length, count, covered: count / wordsOf(name).length }]
  })
  const most = Math.max(...found.map((match) => match.count))
  const fullest = found.filter((match) => match.count === most)
  const covered = Math.max(...fullest.map((match) => match.covered))
  return only(fullest.filter((match) => match.covered === covered))
}

/** A reference as it may be written: by position or by name, with or without its words. */
const written = /\{\{\s*([^{}|]*?)\s*(?:\|([^{}]*))?\}\}/gu

interface Mention {
  /** What stands in the sentence. */
  readonly words: string
  /** The step's use it names, when one can be told. */
  readonly use: Option.Option<number>
}

/** The position among the step's uses that a reference's target means. */
const targeted = (target: string, words: string, names: readonly string[]): Option.Option<number> => {
  if (/^\d+$/u.test(target)) {
    return Number(target) < names.length ? Option.some(Number(target)) : Option.none()
  }
  return Option.orElse(ingredientPosition(names, target), () =>
    Option.map(startsWithName(wordsOf(target === "" ? words : target), names), (match) => match.position)
  )
}

/** The sentence cut at its references: text, mention, text, and so on. */
const split = (
  text: string,
  names: readonly string[]
): { readonly texts: readonly string[]; readonly mentions: readonly Mention[] } => {
  const texts: string[] = []
  const mentions: Mention[] = []
  let end = 0
  for (const match of text.matchAll(written)) {
    const [whole, target = "", given] = match
    const words = given === undefined || given.trim() === "" ? target : given
    texts.push(text.slice(end, match.index))
    mentions.push({ words, use: targeted(target, words, names) })
    end = match.index + whole.length
  }
  texts.push(text.slice(end))
  return { texts, mentions }
}

/** The units a sentence's amount may be written in. A count of pieces needs none. */
const spelled: Readonly<Record<string, Unit>> = {
  g: "g",
  г: "g",
  гр: "g",
  грам: "g",
  грами: "g",
  грамів: "g",
  gram: "g",
  grams: "g",
  kg: "kg",
  кг: "kg",
  ml: "ml",
  мл: "ml",
  l: "l",
  л: "l",
  pcs: "piece",
  pc: "piece",
  шт: "piece"
}

const unit = Object.keys(spelled)
  .toSorted((left, right) => right.length - left.length)
  .join("|")
// Not the end of a range or a fraction ("2-3", "1/2"), nor a part of a longer number or word.
const amount = String.raw`(?<![\p{L}\d.,/–—-])(\d+(?:[.,]\d+)?)(?:\s?(${unit})(?![\p{L}])\.?)?`
const amountAtEnd = new RegExp(String.raw`${amount}\s+((?:of\s+)?(?:the\s+)?)$`, "iu")
const amountInText = new RegExp(String.raw`${amount}\s+`, "giu")
const phrase = /^[\p{L}'’ʼ-]+(?:\s+[\p{L}'’ʼ-]+){0,4}/u
/** Words that make the amount after them a portion or a part of what goes in, not the whole. */
const portion = /(?<![\p{L}])(?:по|ще|кожн\p{L}*|another|each|per|extra|about|близько|приблизно)\s*$/iu

interface Stated {
  readonly quantity: number
  readonly unit: Unit
}

const statedOf = (match: RegExpExecArray): Stated => ({
  quantity: Number((match[1] ?? "").replace(",", ".")),
  unit: spelled[(match[2] ?? "pcs").toLowerCase()] ?? "piece"
})

/**
 * How far amounts written in a sentence are replaced by the Recipe's own:
 *
 * - `equal`: an amount that says what the step's use says becomes a reference.
 * - `settled`: so does a differing one, when the step's use is the ingredient's only one and the
 *   sentence names it once, so the Recipe's list can only mean that amount.
 */
export type WrittenAmounts = "equal" | "settled"

/** Whether the sentence's amount may give way to the use's: then nothing can contradict the list. */
const replaceable = (stated: Stated, of: Amount, before: string, sole: boolean): boolean => {
  if (portion.test(before)) {
    return false
  }
  const has = toBase(of)
  const said = toBase({ ...of, unit: stated.unit, quantity: of.quantity })
  if (has.unit !== said.unit) {
    return false
  }
  const factor = said.quantity / of.quantity
  return sole || Math.abs(stated.quantity * factor - has.quantity) < 1e-6
}

/** What linking reads of a Recipe, or of an import's draft. */
type Method = Pick<RecipeContent, "ingredients" | "steps">

const linkStep = (content: Method, step: RecipeStep, amounts: WrittenAmounts): string => {
  const uses = step.uses ?? []
  const listed = content.ingredients.map((ingredient) => ingredient.name)
  const names = uses.map((use) => listed[use.ingredient] ?? "")
  const { texts, mentions } = split(step.text, names)

  const usedOnce = (ingredient: number): boolean =>
    content.steps.flatMap((other) => other.uses ?? []).filter((use) => use.ingredient === ingredient).length === 1

  /** The amounts written in plain words right before the name of an ingredient this step uses. */
  const plain = texts.map((text) =>
    Array.from(text.matchAll(amountInText)).flatMap((match) => {
      const start = match.index + match[0].length
      const following = phrase.exec(text.slice(start))?.[0] ?? ""
      const tokens = following.split(/\s+/u)
      return Option.match(startsWithName(tokens.map(ingredientKey), listed), {
        onNone: () => [],
        onSome: ({ position, length }) => {
          const use = uses.findIndex((candidate) => candidate.ingredient === position)
          const words = tokens.slice(0, length).join(" ")
          // The words are taken as they stand, so their spacing has to be single.
          return use === -1 || !text.startsWith(words, start)
            ? []
            : [{ from: match.index, to: start + words.length, words, use, stated: statedOf(match) }]
        }
      })
    })
  )
  const before = texts.map((text) => amountAtEnd.exec(text))
  const times = (use: number): number =>
    mentions.filter((mention) => Option.contains(mention.use, use)).length +
    plain.flat().filter((found) => found.use === use).length

  const fits = (use: number, stated: Stated, preceding: string): boolean => {
    const given = uses[use]
    return (
      given?.amount !== undefined &&
      replaceable(
        stated,
        given.amount,
        preceding,
        amounts === "settled" && usedOnce(given.ingredient) && times(use) === 1
      )
    )
  }

  return texts
    .map((text, index) => {
      let shown = ""
      let end = 0
      for (const found of plain[index] ?? []) {
        if (found.from >= end && fits(found.use, found.stated, text.slice(0, found.from))) {
          shown += text.slice(end, found.from) + stepReference(found.use, found.words)
          end = found.to
        }
      }
      shown += text.slice(end)
      const mention = mentions[index]
      if (mention === undefined) {
        return shown
      }
      return Option.match(mention.use, {
        onNone: () => shown + mention.words,
        onSome: (use) => {
          const match = before[index]
          if (match === null || match === undefined || uses[use]?.amount === undefined) {
            return shown + stepReference(use, mention.words)
          }
          // "30 g {{butter}}" would read the amount twice.
          return fits(use, statedOf(match), text.slice(0, match.index))
            ? shown.slice(0, shown.length - match[0].length) + stepReference(use, mention.words)
            : shown + mention.words
        }
      })
    })
    .join("")
}

const maxText = 4000

/**
 * The content with every step's references in the stored form, for the ingredients the step uses,
 * and written amounts replaced as far as `amounts` allows. A reference that names no use reads as
 * its words. A step with nothing to change is returned as it was.
 */
export const linkStepReferences = <C extends Method>(content: C, amounts: WrittenAmounts): C => {
  const steps = content.steps.map((step) => {
    // Read back once, so a mark that was not written correctly is not stored either.
    const parts = stepParts({ ...step, text: linkStep(content, step, amounts) })
    const linked = parts
      .map((part) => (part._tag === "Text" ? part.text : stepReference(part.use, part.words)))
      .join("")
    const fitted =
      linked.length <= maxText ? linked : parts.map((part) => (part._tag === "Text" ? part.text : part.words)).join("")
    return fitted === step.text || fitted === "" || fitted.length > maxText ? step : { ...step, text: fitted }
  })
  return steps.every((step, index) => step === content.steps[index]) ? content : { ...content, steps }
}

/**
 * The content with each step that has no uses given those its sentence names by ingredient, as an
 * import writes them: `{{name|words}}`. A use carries the ingredient's whole amount when no other
 * step names it, and no amount otherwise, since how much goes in where is not known. Follow with
 * `linkStepReferences`, which puts the references in the stored form.
 */
export const usesFromMentions = <C extends Method>(content: C): C => {
  const listed = content.ingredients.map((ingredient) => ingredient.name)
  const named = content.steps.map((step) =>
    step.uses === undefined
      ? [...new Set(split(step.text, listed).mentions.flatMap((mention) => Option.toArray(mention.use)))]
      : []
  )
  const steps = content.steps.map((step, index) => {
    const uses = (named[index] ?? []).map((ingredient) => {
      const amount = content.ingredients[ingredient]?.amount ?? Option.none()
      const once = named.filter((other) => other.includes(ingredient)).length === 1
      return once && Option.isSome(amount) ? { ingredient, amount: amount.value } : { ingredient }
    })
    return uses.length === 0 ? step : { ...step, uses }
  })
  return { ...content, steps }
}

/** Where `words` stand as whole words in `text`, from `from` on. */
const standing = (text: string, words: string, from: number): number => {
  for (let at = text.indexOf(words, from); at !== -1; at = text.indexOf(words, at + 1)) {
    if (!/\p{L}$/u.test(text.slice(0, at)) && !/^\p{L}/u.test(text.slice(at + words.length))) {
      return at
    }
  }
  return -1
}

/**
 * A step's sentence in the stored form after an editor that showed only its words. `text` is what
 * the editor holds and `useAt` gives where each of the old step's uses is now, none for one that is
 * gone. A sentence left alone keeps its references where they were. In a changed one each is put
 * back on its words, in order, and words that are gone are plain text.
 */
export const rewrittenStep = (
  before: RecipeStep,
  text: string,
  useAt: (use: number) => Option.Option<number>
): string => {
  const parts = stepParts(before)
  const referenced = (use: number, words: string): string =>
    Option.match(useAt(use), { onNone: () => words, onSome: (at) => stepReference(at, words) })
  if (text === stepWords(before).trim()) {
    return parts
      .map((part) => (part._tag === "Text" ? part.text : referenced(part.use, part.words)))
      .join("")
      .trim()
  }
  let rewritten = ""
  let end = 0
  for (const part of parts) {
    const at = part._tag === "Use" ? standing(text, part.words, end) : -1
    if (part._tag === "Use" && at !== -1) {
      rewritten += text.slice(end, at) + referenced(part.use, part.words)
      end = at + part.words.length
    }
  }
  return rewritten + text.slice(end)
}
