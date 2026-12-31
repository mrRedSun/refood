import { Option } from "effect"
import { type Amount, toBase, type Unit } from "./Quantity.ts"
import type { RecipeContent, RecipeStep, StepUse } from "./Recipe.ts"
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

/** The endings of a Ukrainian noun's or adjective's cases and of an English plural. */
const endings = new Set(
  [
    ["", "а", "у", "ю", "я", "и", "і", "ї", "о", "е", "є", "ь"],
    ["ом", "ем", "єм", "ам", "ям", "ами", "ями", "ах", "ях", "ів", "їв", "ей", "ой"],
    ["ою", "ею", "єю", "ий", "ій", "ого", "ому", "им", "их", "іх", "ими", "іми", "ої"],
    ["s", "es"]
  ].flat()
)

/** Whether two words differ in their ending alone, as the cases and plurals of one word do. */
const sameWord = (left: string, right: string): boolean => {
  let shared = 0
  while (shared < left.length && left[shared] === right[shared]) {
    shared += 1
  }
  const longest = Math.max(left.length, right.length)
  // A short word shares most of its letters with other words ("сир" and "сироп", "corn" and
  // "cord"), so what follows the shared part has to be an ending.
  if (Math.min(left.length, right.length) <= 4 && ![left, right].every((word) => endings.has(word.slice(shared)))) {
    return false
  }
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
  /** Whether it was written by position among the step's uses rather than by name. */
  readonly byPosition: boolean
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
    mentions.push({ words, use: targeted(target, words, names), byPosition: /^\d+$/u.test(target) })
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
const number = String.raw`(?<![\p{L}\d.,/–—-])(\d+(?:[.,]\d+)?)`
const unitWord = String.raw`(${unit})(?![\p{L}])`
const amount = String.raw`${number}(?:\s?${unitWord}\.?)?`
const amountAtEnd = new RegExp(String.raw`${amount}\s+((?:of\s+)?(?:the\s+)?)$`, "iu")
const amountInText = new RegExp(String.raw`${amount}\s+(?:of\s+)?`, "giu")
// After the words an amount needs its unit, since a bare number there may count anything. In
// brackets it may stand anywhere; after a comma or a dash only where the phrase ends with it, so
// "30 g at a time" and "30 g of flour" are not the amount of the word before.
const bracketed = String.raw`\s*\(\s*${number}\s?${unitWord}\.?\s*\)`
const setOff = String.raw`(?:\s*,|\s+[–—-])\s*${number}\s?${unitWord}(?=\.?\s*(?:$|[,;:!?)]|\.|(?:і|та|й|and|then)(?![\p{L}])))`
const amountAfter = new RegExp(String.raw`^(?:${bracketed}|${setOff})`, "iu")
const amountsAfter = new RegExp(String.raw`${bracketed}|${setOff}`, "giu")
// An amount a mention's own words start or end with.
const leadingAmount = new RegExp(String.raw`^${amount}\s+(?:of\s+)?`, "iu")
const trailingAmount = new RegExp(
  String.raw`(?:${bracketed}|(?:\s*,|\s+[–—-])?\s+${number}\s?${unitWord}\.?)\s*$`,
  "iu"
)
const phrase = /^[\p{L}'’ʼ-]+(?:\s+[\p{L}'’ʼ-]+){0,4}/u
/** Words that make the amount after them a portion or a part of what goes in, not the whole. */
const portion = /(?<![\p{L}])(?:по|ще|кожн\p{L}*|another|each|per|extra|about|близько|приблизно)\s*$/iu

interface Stated {
  readonly quantity: number
  readonly unit: Unit
}

const stated = (quantity: string, unit: string | undefined): Stated => ({
  quantity: Number(quantity.replace(",", ".")),
  unit: spelled[(unit ?? "pcs").toLowerCase()] ?? "piece"
})

/** The amount an `amountAfter` match states, in whichever of its two shapes. */
const statedAfter = (match: RegExpExecArray): Stated => stated(match[1] ?? match[3] ?? "", match[2] ?? match[4])

/** The amount written inside a mention's words, and the words without it. */
const amountWithin = (words: string): Option.Option<{ readonly said: Stated; readonly words: string }> => {
  const first = leadingAmount.exec(words)
  if (first !== null) {
    return Option.some({ said: stated(first[1] ?? "", first[2]), words: words.slice(first[0].length) })
  }
  const last = trailingAmount.exec(words)
  return last === null ? Option.none() : Option.some({ said: statedAfter(last), words: words.slice(0, last.index) })
}

/** A plain mention of a used ingredient with its amount beside it: the span it replaces. */
interface Found {
  readonly from: number
  readonly to: number
  readonly words: string
  readonly use: number
  readonly stated: Stated
  /** What stands before the amount and its words, where a portion would be told. */
  readonly preceding: string
}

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

  const useOf = (position: number): number => uses.findIndex((candidate) => candidate.ingredient === position)

  /** Amounts written in plain words right before the name of an ingredient this step uses. */
  const ahead = (text: string): readonly Found[] =>
    Array.from(text.matchAll(amountInText)).flatMap((match) => {
      const start = match.index + match[0].length
      const tokens = (phrase.exec(text.slice(start))?.[0] ?? "").split(/\s+/u)
      return Option.match(startsWithName(tokens.map(ingredientKey), listed), {
        onNone: () => [],
        onSome: ({ position, length }) => {
          const use = useOf(position)
          const words = tokens.slice(0, length).join(" ")
          // The words are taken as they stand, so their spacing has to be single.
          return use === -1 || !text.startsWith(words, start)
            ? []
            : [
                {
                  from: match.index,
                  to: start + words.length,
                  words,
                  use,
                  stated: stated(match[1] ?? "", match[2]),
                  preceding: text.slice(0, match.index)
                }
              ]
        }
      })
    })

  /** The same, written after the name. */
  const behind = (text: string): readonly Found[] =>
    Array.from(text.matchAll(amountsAfter)).flatMap((match) => {
      const before = text.slice(0, match.index)
      const tokens = Array.from(before.matchAll(/[\p{L}'’ʼ-]+/gu)).slice(-5)
      // The longest run of words ending here that is a name, so "sour cream" wins over "cream".
      for (const [index, token] of tokens.entries()) {
        const words = before.slice(token.index)
        const run = tokens.slice(index).map((word) => ingredientKey(word[0]))
        const named = Option.filter(startsWithName(run, listed), ({ length }) => length === run.length)
        if (Option.isSome(named) && /^[\p{L}'’ʼ -]+$/u.test(words) && !articles.has(run[0] ?? "")) {
          const use = useOf(named.value.position)
          return use === -1
            ? []
            : [
                {
                  from: token.index,
                  to: match.index + match[0].length,
                  words,
                  use,
                  stated: statedAfter(match),
                  preceding: text.slice(0, token.index)
                }
              ]
        }
      }
      return []
    })

  // A mention's own amount is its mention's to settle, so it is not looked for again here.
  const plain = texts.map((text, index) => {
    const own = index === 0 ? 0 : (amountAfter.exec(text)?.[0].length ?? 0)
    const found = [...ahead(text), ...behind(text)].filter((one) => one.from >= own)
    return found.toSorted((left, right) => left.from - right.from)
  })
  const times = (use: number): number =>
    mentions.filter((mention) => Option.contains(mention.use, use)).length +
    plain.flat().filter((found) => found.use === use).length

  const fits = (use: number, said: Stated, preceding: string): boolean => {
    const given = uses[use]
    return (
      given?.amount !== undefined &&
      replaceable(
        said,
        given.amount,
        preceding,
        amounts === "settled" && usedOnce(given.ingredient) && times(use) === 1
      )
    )
  }

  let linked = ""
  /** How much of the next text is already taken by the mention before it. */
  let taken = 0
  for (const [index, text] of texts.entries()) {
    let shown = ""
    let end = taken
    for (const found of plain[index] ?? []) {
      if (found.from >= end && fits(found.use, found.stated, found.preceding)) {
        shown += text.slice(end, found.from) + stepReference(found.use, found.words)
        end = found.to
      }
    }
    shown += text.slice(end)
    taken = 0
    const mention = mentions[index]
    if (mention === undefined) {
      linked += shown
    } else if (Option.isNone(mention.use)) {
      linked += shown + mention.words
    } else {
      const use = mention.use.value
      const given = uses[use]?.amount
      // A bare number counts pieces; beside grams or millilitres it is part of the name ("00 flour").
      const within = Option.filter(
        amountWithin(mention.words),
        ({ said }) => given !== undefined && (said.unit !== "piece" || given.unit === "piece")
      )
      if (Option.isSome(within) && !fits(use, within.value.said, shown)) {
        linked += shown + mention.words
        continue
      }
      const words = Option.match(within, { onNone: () => mention.words, onSome: (found) => found.words })
      const reference = stepReference(use, words)
      const before = amountAtEnd.exec(shown)
      const after = amountAfter.exec(texts[index + 1] ?? "")
      // An amount written beside a reference would be read twice.
      if (uses[use]?.amount === undefined || (before === null && after === null)) {
        linked += shown + reference
      } else if (before !== null) {
        const [whole, quantity = "", unit, article = ""] = before
        linked += fits(use, stated(quantity, unit), shown.slice(0, before.index))
          ? shown.slice(0, shown.length - whole.length) + article.replace(/^of\s+/iu, "") + reference
          : shown + words
      } else if (after !== null && fits(use, statedAfter(after), shown)) {
        linked += shown + reference
        taken = after[0].length
      } else {
        linked += shown + words
      }
    }
  }
  return linked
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

/** Words that make a mention a part of its ingredient, so another step holds the rest. */
const part =
  /(?<!\p{L})(?:half|halves|the rest|rest of|remaining|remainder|половин\p{L}*|решт\p{L}*|залишок|залишк\p{L}*|частин\p{L}*)(?!\p{L})/iu

/** The few words before a mention, where "half of" would stand. */
const justBefore = /(?:[\p{L}'’ʼ-]+\s+){0,3}$/u

/**
 * The content with a use added for each ingredient that no step uses but a sentence names by
 * reference: the first step naming it gets its whole listed amount, and later ones only their words.
 * One named by several steps with words that split it is left unused, since how much goes where is
 * not known. Follow with `linkStepReferences`.
 */
export const addNamedUses = <C extends Method>(content: C): C => {
  const listed = content.ingredients.map((ingredient) => ingredient.name)
  const used = new Set(content.steps.flatMap((step) => (step.uses ?? []).map((use) => use.ingredient)))
  // A position past the step's uses says nothing: its words are matched, and it must not come to
  // mean an added use.
  const byWords = content.steps.map((step) =>
    step.text.replace(/\{\{\s*(\d+)\s*(?=\|)/gu, (reference, position) =>
      Number(position) < (step.uses?.length ?? 0) ? reference : "{{"
    )
  )
  const named = byWords.map((text) => {
    const { texts, mentions } = split(text, listed)
    return mentions.flatMap((mention, at) =>
      // A position counts the step's own uses, so it says nothing about the list.
      mention.byPosition
        ? []
        : Option.toArray(
            Option.map(mention.use, (ingredient) => ({
              ingredient,
              split: part.test((justBefore.exec(texts[at] ?? "")?.[0] ?? "") + mention.words)
            }))
          )
    )
  })
  const added = content.steps.map((): StepUse[] => [])
  for (const [ingredient, { amount }] of content.ingredients.entries()) {
    const naming = named.flatMap((mentions, step) => {
      const own = mentions.filter((mention) => mention.ingredient === ingredient)
      return own.length === 0 ? [] : [{ step, split: own.some((mention) => mention.split) }]
    })
    const [first, ...later] = naming
    if (
      !used.has(ingredient) &&
      Option.isSome(amount) &&
      first !== undefined &&
      (later.length === 0 || !naming.some((one) => one.split))
    ) {
      added[first.step]?.push({ ingredient, amount: amount.value })
    }
  }
  if (added.every((uses) => uses.length === 0)) {
    return content
  }
  const steps = content.steps.map((step, index) => {
    const more = added[index] ?? []
    if (more.length === 0) {
      return step
    }
    return { ...step, text: byWords[index] ?? step.text, uses: [...(step.uses ?? []), ...more] }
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
