import { Amount, clipText, type Unit } from "@refood/domain"
import { Option, Schema } from "effect"

/** An ingredient line split into its name and the amount it states, if any. */
export interface ParsedLine {
  readonly name: string
  readonly amount: Option.Option<Amount>
}

const vulgarFractions: Readonly<Record<string, string>> = {
  "½": "1/2",
  "⅓": "1/3",
  "⅔": "2/3",
  "¼": "1/4",
  "¾": "3/4",
  "⅕": "1/5",
  "⅖": "2/5",
  "⅗": "3/5",
  "⅘": "4/5",
  "⅙": "1/6",
  "⅚": "5/6",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8"
}

/** Unit words as pages write them, in English and Ukrainian, with the domain unit and a factor into it. */
const unitWords: readonly (readonly [RegExp, Unit, number])[] = [
  [/^(ст\.?\s?л\.?|столов(а|і|их)\s+ложк(а|и|ок)|tbsp\.?|tbs\.?|tablespoons?|tbl\.?)/iu, "tbsp", 1],
  [/^(ч\.?\s?л\.?|чайн(а|і|их)\s+ложк(а|и|ок)|tsp\.?|teaspoons?)/iu, "tsp", 1],
  [/^(склянк(а|и|ок)|скл\.?|glass(es)?)/iu, "glass", 1],
  [/^(cups?|c\.)/iu, "cup", 1],
  [/^(кілограм(и|ів)?|кг|kilograms?|kilos?|kgs?)/iu, "kg", 1],
  [/^(грам(и|ів|а)?|гр\.?|г\.?|grams?|grammes?|gr\.?|g)/iu, "g", 1],
  [/^(мілілітр(и|ів|а)?|мл|milliliters?|millilitres?|ml)/iu, "ml", 1],
  [/^(літр(и|ів|а)?|л\.?|liters?|litres?|l)/iu, "l", 1],
  [/^(ounces?|oz\.?)/iu, "g", 28.349523125],
  [/^(pounds?|lbs?\.?)/iu, "g", 453.59237],
  [/^(штук(а|и)?|шт\.?|pieces?|pcs?\.?)/iu, "piece", 1]
]

const numberPattern = String.raw`\d+(?:[.,]\d+)?(?:\s+\d+\/\d+)?|\d+\/\d+`
const leadingQuantity = new RegExp(
  String.raw`^(${numberPattern})(?:\s*(?:-|–|—|to|до)\s*(?:${numberPattern}))?(?=[\s\p{L}(]|$)`,
  "iu"
)
const trailingQuantity = new RegExp(
  String.raw`^(.+?)\s*[-–—:]\s*(${numberPattern})(?:\s*[-–—]\s*(?:${numberPattern}))?\s*(.*)$`,
  "iu"
)

/** A written quantity as a number: "2", "1,5", "1/2" or "1 1/2". */
export const readQuantity = (text: string): number | undefined => {
  const [whole = "", fraction] = text.trim().split(/\s+/u)
  const parse = (part: string): number | undefined => {
    if (part.includes("/")) {
      const [top = "", bottom = ""] = part.split("/")
      const denominator = Number(bottom)
      return denominator === 0 ? undefined : Number(top) / denominator
    }
    const value = Number(part.replace(",", "."))
    return Number.isFinite(value) ? value : undefined
  }
  const first = parse(whole)
  if (first === undefined) {
    return undefined
  }
  if (fraction === undefined) {
    return first
  }
  const second = parse(fraction)
  return second === undefined ? undefined : first + second
}

const normalizeLine = (line: string): string =>
  line
    .replace(/(\d)([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/gu, "$1 $2")
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/gu, (fraction) => vulgarFractions[fraction] ?? fraction)
    .replace(/⁄/gu, "/")
    .replace(/\s+/gu, " ")
    .trim()

/** The unit a line starts with after its quantity, and what is left. */
const readUnit = (
  rest: string
): { readonly unit: Unit; readonly factor: number; readonly rest: string } | undefined => {
  for (const [pattern, unit, factor] of unitWords) {
    const match = pattern.exec(rest)
    if (match !== null) {
      const after = rest.slice(match[0].length)
      // A unit must stand alone: "g" is not the start of "garlic", nor "л" of "лимон".
      if (after === "" || /^[\s.,;:)]/u.test(after) || match[0].endsWith(".")) {
        return { unit, factor, rest: after }
      }
    }
  }
  return undefined
}

const toAmount = (quantity: number, unit: Unit, factor: number): Option.Option<Amount> =>
  Schema.decodeUnknownOption(Amount)({ quantity: Math.round(quantity * factor * 1000) / 1000, unit })

const cleanName = (name: string): string =>
  clipText(
    name
      .trim()
      .replace(/^\([^)]*\)\s*/u, "")
      .replace(/^(of|з)\s+/iu, "")
      .replace(/^[\s.,;:–—-]+|[\s,;:–—-]+$/gu, "")
      .trim(),
    200
  ).trim()

const withAmount = (name: string, quantityText: string, unitText: string): ParsedLine | undefined => {
  const quantity = readQuantity(quantityText)
  if (quantity === undefined || quantity <= 0) {
    return undefined
  }
  const unit = readUnit(unitText)
  return unit === undefined
    ? { name, amount: toAmount(quantity, "piece", 1) }
    : { name: name === "" ? cleanName(unit.rest) : name, amount: toAmount(quantity, unit.unit, unit.factor) }
}

/**
 * Splits an ingredient line from a page into its name and stated amount: "1 1/2 cups (190 g)
 * flour", "200 г борошна", "Буряк — 2 шт.", "2 eggs" (2 pieces). A range is read as its lower
 * end. A line with no quantity, or a unit the domain has no measure for, keeps the whole line as
 * its name and states no amount, so nothing is invented.
 */
export const parseIngredientLine = (raw: string): ParsedLine | undefined => {
  const line = normalizeLine(raw)
  if (line === "") {
    return undefined
  }
  const leading = leadingQuantity.exec(line)
  if (leading !== null) {
    const rest = line.slice(leading[0].length).trim()
    const unit = readUnit(rest)
    const name = cleanName(unit === undefined ? rest : unit.rest)
    const parsed = withAmount(name, leading[1] ?? "", rest)
    if (parsed !== undefined && parsed.name !== "") {
      return parsed
    }
  }
  const trailing = trailingQuantity.exec(line)
  if (trailing !== null) {
    const name = cleanName(trailing[1] ?? "")
    const parsed = name === "" ? undefined : withAmount(name, trailing[2] ?? "", trailing[3] ?? "")
    if (parsed !== undefined) {
      return parsed
    }
  }
  const name = cleanName(line)
  return name === "" ? undefined : { name, amount: Option.none() }
}
