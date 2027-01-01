// Whether two words are forms of one food's name, in Ukrainian or English: "яйце" and "яєць",
// "tomato" and "tomatoes". A wrong "same" changes an amount, so it is worse than a missed one:
// a word is compared by a closed list of endings, and one the list would get wrong is spelled out.
// Words come lower-case, with every apostrophe written as "'".

/** Ukrainian words that change inside, or are too short or too like another for the endings. */
const forms = [
  "яйце яйця яєць яйцю яйцем",
  "перець перцю перця перцем перці перців",
  "сіль солі сіллю",
  "сік соку соком соки соків",
  "кріп кропу кропом",
  "цукор цукру цукром",
  "оцет оцту оцтом",
  "огірок огірка огірки огірків",
  "кабачок кабачка кабачки кабачків",
  "горошок горошку горошком",
  "сирок сирка сирки сирків",
  "вершки вершків вершками",
  "дріжджі дріжджів дріжджами",
  "стегно стегна стегон",
  "ягода ягоди ягоду ягід",
  "вишня вишні вишню вишень",
  "картопля картоплі картоплю картоплею картопель",
  "сир сиру сиром сири сирів",
  "рис рису рисом",
  "мед меду медом",
  "мак маку маком",
  "нут нуту нутом",
  "чай чаю чаєм чаї чаїв",
  "креветка креветки креветку креветок",
  "сосиска сосиски сосиску сосисок",
  "оливка оливки оливку оливок",
  "родзинка родзинки родзинку родзинок",
  "соя сої сою соєю",
  // English
  "leaf leaves",
  "loaf loaves",
  "half halves",
  "mango mangos mangoes",
  "chili chilli chilis chillis chilies chillies"
].map((row) => row.split(" "))

/** Words that are only themselves: by the endings, each would pass for a form of another food. */
const alone = new Set([
  "молоки", // milt, not milk
  "мака" // maca, not poppy seed
])

const spelledOut = new Set(forms.flat())

/**
 * The Ukrainian patterns of endings, one per kind of word. Two words are forms of one when some
 * pattern gives both from the same stem, so "молоко" (neuter) never passes for "молоки".
 */
const patterns: readonly (readonly string[])[] = [
  // Nouns: морква, груша, цибуля, олія, лимон, корж, лосось, яблуко.
  ["", "а", "и", "у", "ою"],
  ["а", "і", "у", "ею"],
  ["я", "і", "ю", "ею", "ь"],
  ["я", "ї", "ю", "єю", "й"],
  ["", "а", "у", "и", "ів", "ом", "ові"],
  ["", "і", "ів", "а", "у", "ем"],
  ["ь", "я", "ю", "і", "ів", "ем"],
  ["", "о", "а", "у", "ом"],
  // Adjectives: курячий, синій.
  ["ий", "а", "е", "і", "у", "ого", "ої", "ому", "ою", "им", "их", "ими"],
  ["ій", "я", "є", "і", "ю", "ього", "ьої", "ьому", "ім", "іх", "іми"]
]

/** The shortest stem an ending is taken off, and the shortest word that may have none. */
const shortestStem = 3
const shortestBare = 4

const letters = (word: string): number => word.replace(/[^\p{L}]/gu, "").length

const endsIn = (word: string, ending: string, stem: string): boolean =>
  word === `${stem}${ending}` && letters(stem) >= (ending === "" ? shortestBare : shortestStem)

const sameUkrainian = (left: string, right: string): boolean =>
  patterns.some((endings) =>
    endings.some((ending) => {
      const stem = left.slice(0, left.length - ending.length)
      return endsIn(left, ending, stem) && endings.some((other) => endsIn(right, other, stem))
    })
  )

/** The English plurals a word can have. Only a plural is made from a word, never the reverse. */
const plurals = (word: string): readonly string[] => {
  if (letters(word) < shortestStem) {
    return []
  }
  if (/[^aeiou]y$/u.test(word)) {
    return [`${word.slice(0, -1)}ies`]
  }
  if (/(?:s|x|z|ch|sh)$/u.test(word)) {
    return [`${word}es`]
  }
  return word.endsWith("o") ? [`${word}s`, `${word}es`] : [`${word}s`]
}

const ukrainian = /^[а-щьюяєіїґ'-]+$/u
const english = /^[a-z'-]+$/u

/** Whether two words are the same one, in any of the forms a food's name takes. */
export const sameFoodWord = (left: string, right: string): boolean => {
  if (left === right) {
    return true
  }
  if (spelledOut.has(left) || spelledOut.has(right)) {
    return forms.some((row) => row.includes(left) && row.includes(right))
  }
  if (alone.has(left) || alone.has(right)) {
    return false
  }
  if (ukrainian.test(left) && ukrainian.test(right)) {
    return sameUkrainian(left, right)
  }
  return english.test(left) && english.test(right) && (plurals(left).includes(right) || plurals(right).includes(left))
}
