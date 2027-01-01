/**
 * Writes `packages/domain/src/foods.json` from `foods.ts` and USDA FoodData Central's SR Legacy
 * download (docs/food-data.md):
 *
 *   node scripts/food-facts/build.ts <directory of the unpacked CSV files>
 */
import { createReadStream } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { foods, type Listed, type Weight } from "./foods.ts"

const directory = process.argv[2]
if (directory === undefined) {
  throw new Error("usage: node scripts/food-facts/build.ts <SR Legacy CSV directory>")
}

/** The cells of one line. Every cell of these files is quoted, a quote inside one doubled, and none holds a line break. */
const cells = (line: string): readonly string[] =>
  Array.from(line.matchAll(/"((?:[^"]|"")*)"/gu), (match) => (match[1] ?? "").replaceAll('""', '"'))

/** The rows of a CSV file as records of its header's columns. */
const rows = async function* (file: string): AsyncGenerator<(column: string) => string> {
  const lines = createInterface({ input: createReadStream(join(directory, file), "utf8"), crlfDelay: Infinity })
  let header: readonly string[] | undefined
  for await (const line of lines) {
    const values = cells(line)
    if (header === undefined) {
      header = values
      continue
    }
    const columns = header
    yield (column) => {
      const value = values[columns.indexOf(column)]
      if (value === undefined) {
        throw new Error(`${file} has no column "${column}" in: ${line}`)
      }
      return value
    }
  }
}

const number = (text: string, what: string): number => {
  const value = Number(text)
  if (text === "" || !Number.isFinite(value)) {
    throw new Error(`${what} is not a number: "${text}"`)
  }
  return value
}

const wanted = new Set(foods.flatMap((food) => (food.source.kind === "usda" ? [String(food.source.fdcId)] : [])))

const descriptions = new Map<string, string>()
for await (const row of rows("food.csv")) {
  if (wanted.has(row("fdc_id"))) {
    descriptions.set(row("fdc_id"), row("description"))
  }
}

/** FoodData Central's ids of energy in kcal, protein, total fat and carbohydrate by difference. */
const nutrientIds = { "1008": "kcal", "1003": "proteinG", "1004": "fatG", "1005": "carbsG" } as const
const isNutrient = (id: string): id is keyof typeof nutrientIds => id in nutrientIds

const nutrients = new Map<string, Map<string, number>>()
for await (const row of rows("food_nutrient.csv")) {
  const id = row("fdc_id")
  const nutrient = row("nutrient_id")
  if (wanted.has(id) && isNutrient(nutrient)) {
    const found = nutrients.get(id) ?? new Map<string, number>()
    nutrients.set(id, found.set(nutrientIds[nutrient], number(row("amount"), `${nutrient} of ${id}`)))
  }
}

interface Portion {
  readonly name: string
  readonly gramsEach: number
}

const portions = new Map<string, Portion[]>()
for await (const row of rows("food_portion.csv")) {
  const id = row("fdc_id")
  if (wanted.has(id)) {
    const found = portions.get(id) ?? []
    found.push({
      name: row("modifier") || row("portion_description"),
      gramsEach: number(row("gram_weight"), `a portion of ${id}`) / number(row("amount"), `a portion of ${id}`)
    })
    portions.set(id, found)
  }
}

const round = (value: number, places: number): number => Math.round(value * 10 ** places) / 10 ** places

/** USDA writes a tablespoon both ways. */
const spelled = (name: string): readonly string[] => (name === "tbsp" ? ["tbsp", "tablespoon"] : [name])

const portionGrams = (food: Listed, name: string): number => {
  const all = food.source.kind === "usda" ? (portions.get(String(food.source.fdcId)) ?? []) : []
  const found =
    all.find((portion) => spelled(name).includes(portion.name)) ??
    all.find((portion) => portion.name.startsWith(`${name}, fluid`)) ??
    all.find((portion) => spelled(name).some((spelling) => portion.name.startsWith(spelling)))
  if (found === undefined) {
    throw new Error(`${food.id}: no portion "${name}" among ${all.map((portion) => portion.name).join("; ")}`)
  }
  return found.gramsEach
}

const pieceGrams = (food: Listed, weight: Weight): number =>
  typeof weight === "number" ? weight : round(portionGrams(food, weight.portion), 1)

/** A US cup and tablespoon, the measures of USDA's portions. */
const measures = { cup: 236.588, tbsp: 14.787 }

const density = (food: Listed, ml: NonNullable<Listed["ml"]>): number =>
  typeof ml === "number" ? ml : round(portionGrams(food, ml) / measures[ml], 2)

/** Grams in a pound, which USDA's yield of a bird is stated for. */
const pound = 453.592

const share = (food: Listed, edible: Weight): number =>
  typeof edible === "number" ? edible : round(portionGrams(food, edible.portion) / pound, 2)

const per100g = (food: Listed) => {
  if (food.source.kind === "typical") {
    const [kcal, proteinG, fatG, carbsG] = food.source.per100g
    return { kcal, proteinG, fatG, carbsG }
  }
  const id = String(food.source.fdcId)
  const found = nutrients.get(id)
  const of = (name: string): number => {
    const value = found?.get(name)
    if (value === undefined) {
      throw new Error(`${food.id}: USDA ${id} states no ${name}`)
    }
    return value
  }
  // USDA gives lard 902 kcal by a factor of its own; 900 is the most the app holds of any food.
  return { kcal: Math.min(of("kcal"), 900), proteinG: of("proteinG"), fatG: of("fatG"), carbsG: of("carbsG") }
}

const source = (food: Listed) => {
  if (food.source.kind === "typical") {
    return { _tag: "Typical" }
  }
  const { fdcId } = food.source
  const description = descriptions.get(String(fdcId))
  if (description === undefined) {
    throw new Error(`${food.id}: USDA has no food ${String(fdcId)}`)
  }
  return { _tag: "Usda", fdcId, description }
}

const names = (text: string): readonly string[] => text.split("|")

const built = foods.map((food) => ({
  id: food.id,
  source: source(food),
  per100g: per100g(food),
  en: names(food.en),
  uk: names(food.uk),
  ...(food.assumed === undefined ? {} : { assumed: names(food.assumed) }),
  ...(food.piece === undefined ? {} : { gramsPerPiece: pieceGrams(food, food.piece) }),
  ...(food.ml === undefined ? {} : { gramsPerMl: density(food, food.ml) }),
  ...(food.dry === undefined ? {} : { dry: food.dry }),
  ...(food.atMost === undefined ? {} : { atMostG: food.atMost }),
  ...(food.negligible === undefined ? {} : { negligible: food.negligible }),
  ...(food.edible === undefined ? {} : { edibleShare: share(food, food.edible) })
}))

const output = fileURLToPath(new URL("../../packages/domain/src/foods.json", import.meta.url))
// One food a line, so that a change reads as the foods it changes.
await writeFile(output, `[\n${built.map((food) => JSON.stringify(food)).join(",\n")}\n]\n`)
console.log(`${String(built.length)} foods written to ${output}`)
