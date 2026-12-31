import { clipText, Ingredient, inKitchenUnits, isKitchenUnit, type Locale, RecipeStep, Servings } from "@refood/domain"
import { Option, Schema } from "effect"
import { detailsOf, type RecipeDetails } from "./Draft.ts"
import { jsonLdBlocks, textOfHtml } from "./Html.ts"
import { parseIngredientLine } from "./IngredientLine.ts"

/**
 * What a page's JSON-LD `Recipe` states. Amounts stated here carry no confidence value: the page
 * stated them, no model read them.
 */
export interface PageRecipe {
  readonly title: Option.Option<string>
  readonly locale: Option.Option<Locale>
  readonly servings: Option.Option<Servings>
  readonly ingredients: readonly Ingredient[]
  readonly steps: readonly RecipeStep[]
  readonly details: RecipeDetails
}

/** Whether the page's JSON-LD alone makes a Recipe, so the model need not read the page. */
export const isComplete = (recipe: PageRecipe): boolean =>
  Option.isSome(recipe.title) && recipe.ingredients.length > 0 && recipe.steps.length > 0

/** Nodes visited in one page's JSON-LD, and how deep, at most. */
const maxNodes = 500
const maxDepth = 8

const Text = Schema.Union([Schema.String, Schema.Finite])

const Node = Schema.Record(Schema.String, Schema.Unknown)
type Node = typeof Node.Type

const RecipeNode = Schema.Struct({
  "@type": Schema.optional(Schema.Unknown),
  name: Schema.optional(Schema.Unknown),
  headline: Schema.optional(Schema.Unknown),
  recipeIngredient: Schema.optional(Schema.Unknown),
  ingredients: Schema.optional(Schema.Unknown),
  recipeInstructions: Schema.optional(Schema.Unknown),
  recipeYield: Schema.optional(Schema.Unknown),
  yield: Schema.optional(Schema.Unknown),
  inLanguage: Schema.optional(Schema.Unknown),
  description: Schema.optional(Schema.Unknown),
  prepTime: Schema.optional(Schema.Unknown),
  cookTime: Schema.optional(Schema.Unknown),
  totalTime: Schema.optional(Schema.Unknown),
  tool: Schema.optional(Schema.Unknown)
})

const InstructionNode = Schema.Struct({
  "@type": Schema.optional(Schema.Unknown),
  text: Schema.optional(Schema.Unknown),
  name: Schema.optional(Schema.Unknown),
  item: Schema.optional(Schema.Unknown),
  itemListElement: Schema.optional(Schema.Unknown),
  timeRequired: Schema.optional(Schema.Unknown),
  performTime: Schema.optional(Schema.Unknown),
  totalTime: Schema.optional(Schema.Unknown)
})

const asNode = Schema.decodeUnknownOption(Node)
const asText = Schema.decodeUnknownOption(Text)
const asServings = Schema.decodeUnknownOption(Servings)
const asIngredient = Schema.decodeUnknownOption(Ingredient)
const asStep = Schema.decodeUnknownOption(RecipeStep)
const parseJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

const listOf = (value: unknown): readonly unknown[] =>
  Array.isArray(value) ? value : value === undefined ? [] : [value]

const typesOf = (value: unknown): readonly string[] =>
  listOf(value).flatMap((item) => (typeof item === "string" ? [item.replace(/^.*[/:#]/u, "")] : []))

const isType = (node: { readonly "@type"?: unknown }, type: string): boolean => typesOf(node["@type"]).includes(type)

/** Plain text from a JSON-LD value: a string or number, with any HTML in it reduced to text. */
const plainText = (value: unknown): Option.Option<string> =>
  asText(Array.isArray(value) ? value[0] : value).pipe(
    Option.map((text) =>
      textOfHtml(String(text))
        .replace(/\s*\n\s*/gu, " ")
        .trim()
    ),
    Option.filter((text) => text !== "")
  )

/**
 * Seconds in an ISO 8601 duration such as `PT1H30M` or `P0DT0H20M`. Years and months have no
 * fixed length, so a duration that uses them is not read; neither is one of zero length.
 */
export const parseIsoDuration = (text: string): Option.Option<number> => {
  const match =
    /^P(?:(\d+(?:\.\d+)?)W)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/iu.exec(
      text.trim()
    )
  if (match === null || text.trim().toUpperCase().endsWith("T")) {
    return Option.none()
  }
  const [, weeks, days, hours, minutes, seconds] = match
  const total =
    Number(weeks ?? 0) * 604_800 +
    Number(days ?? 0) * 86_400 +
    Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 +
    Number(seconds ?? 0)
  return total > 0 ? Option.some(Math.round(total)) : Option.none()
}

/**
 * The servings a `recipeYield` states: a number, or the first whole number in a text such as
 * "4 servings" or "на 6 порцій". In a list, the first entry that states one.
 */
export const parseYield = (value: unknown): Option.Option<Servings> => {
  for (const item of listOf(value)) {
    const text = asText(item)
    if (Option.isSome(text)) {
      const number = typeof text.value === "number" ? text.value : Number(/\d+/u.exec(text.value)?.[0] ?? Number.NaN)
      const servings = asServings(number)
      if (Option.isSome(servings)) {
        return servings
      }
    }
  }
  return Option.none()
}

/** The language a JSON-LD `inLanguage` names, when it is one refood reads. */
export const parseLanguage = (value: unknown): Option.Option<Locale> =>
  plainText(value).pipe(
    Option.flatMap((tag) => {
      const language = tag.toLowerCase().split(/[-_]/u)[0]
      return language === "uk"
        ? Option.some("uk" as const)
        : language === "en"
          ? Option.some("en" as const)
          : Option.none()
    })
  )

const step = (text: string, timer: Option.Option<number>): Option.Option<RecipeStep> =>
  asStep({ text: clipText(text, 4000), timerSeconds: Option.getOrNull(timer) })

/** Every step in `recipeInstructions`: text, a list of texts, HowToStep, HowToSection or ItemList, nested. */
const instructionSteps = (value: unknown, depth: number): readonly RecipeStep[] => {
  if (depth > maxDepth) {
    return []
  }
  if (typeof value === "string") {
    return textOfHtml(value)
      .split("\n")
      .flatMap((line) => Option.toArray(step(line, Option.none())))
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => instructionSteps(item, depth + 1))
  }
  const node = Schema.decodeUnknownOption(InstructionNode)(value)
  if (Option.isNone(node)) {
    return []
  }
  const { itemListElement, item, text, name, timeRequired, performTime, totalTime } = node.value
  if (itemListElement !== undefined) {
    return instructionSteps(itemListElement, depth + 1)
  }
  if (item !== undefined && text === undefined) {
    return instructionSteps(item, depth + 1)
  }
  const timer = [timeRequired, performTime, totalTime].reduce<Option.Option<number>>(
    (found, duration) =>
      Option.orElse(found, () => (typeof duration === "string" ? parseIsoDuration(duration) : Option.none())),
    Option.none()
  )
  return Option.toArray(
    Option.orElse(plainText(text), () => plainText(name)).pipe(Option.flatMap((line) => step(line, timer)))
  )
}

const ingredientOf = (line: unknown): Option.Option<Ingredient> =>
  plainText(line).pipe(
    Option.flatMap((text) => Option.fromNullishOr(parseIngredientLine(text))),
    Option.flatMap((parsed) =>
      Option.map(
        asIngredient({ name: parsed.name, amount: null, confidence: null, grams: null, nutrition: null }),
        (named) => {
          const read = { ...named, amount: parsed.amount, confidence: parsed.confidence }
          if (Option.isNone(parsed.asWritten)) {
            return read
          }
          const converted = inKitchenUnits({ ...read, asWritten: parsed.asWritten.value })
          // A measure with no known density stays as it was, and needs no copy beside it.
          return Option.exists(converted.amount, (amount) => isKitchenUnit(amount.unit)) ? converted : read
        }
      )
    )
  )

const minutesOf = (value: unknown): Option.Option<number> =>
  typeof value === "string"
    ? Option.map(parseIsoDuration(value), (seconds) => Math.round(seconds / 60))
    : Option.none()

const toolName = (value: unknown): Option.Option<string> =>
  Option.orElse(plainText(value), () => Option.flatMap(asNode(value), (node) => plainText(node["name"])))

const fromRecipeNode = (raw: Node): PageRecipe => {
  const empty: typeof RecipeNode.Type = {}
  const node = Schema.decodeUnknownOption(RecipeNode)(raw).pipe(Option.getOrElse(() => empty))
  return {
    title: Option.orElse(plainText(node.name), () => plainText(node.headline)).pipe(
      Option.map((title) => clipText(title, 200).trim())
    ),
    locale: parseLanguage(node.inLanguage),
    servings: Option.orElse(parseYield(node.recipeYield), () => parseYield(node.yield)),
    ingredients: listOf(node.recipeIngredient ?? node.ingredients).flatMap((line) =>
      Option.toArray(ingredientOf(line))
    ),
    steps: instructionSteps(node.recipeInstructions, 0),
    details: detailsOf({
      description: Option.getOrUndefined(plainText(node.description)),
      prepMinutes: Option.getOrUndefined(minutesOf(node.prepTime)),
      cookMinutes: Option.getOrUndefined(minutesOf(node.cookTime)),
      totalMinutes: Option.getOrUndefined(minutesOf(node.totalTime)),
      equipment: listOf(node.tool).flatMap((tool) => Option.toArray(toolName(tool)))
    })
  }
}

/** Every `Recipe` node in a JSON-LD document: at its top, in arrays, in `@graph` and under `mainEntity`. */
const recipeNodes = (document: unknown): readonly Node[] => {
  const found: Node[] = []
  let visited = 0
  const visit = (value: unknown, depth: number): void => {
    visited += 1
    if (depth > maxDepth || visited > maxNodes) {
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        visit(item, depth + 1)
      }
      return
    }
    const node = asNode(value)
    if (Option.isNone(node)) {
      return
    }
    if (isType(node.value, "Recipe")) {
      found.push(node.value)
    }
    for (const key of ["@graph", "mainEntity", "mainEntityOfPage"]) {
      if (node.value[key] !== undefined) {
        visit(node.value[key], depth + 1)
      }
    }
  }
  visit(document, 0)
  return found
}

const weight = (recipe: PageRecipe): number =>
  (Option.isSome(recipe.title) ? 1 : 0) + recipe.ingredients.length + recipe.steps.length

/**
 * The page's JSON-LD `Recipe`, when it has one. A page with several (a recipe and the ones it
 * links to) gives the one that states the most.
 */
export const findPageRecipe = (html: string): Option.Option<PageRecipe> => {
  const recipes = jsonLdBlocks(html)
    .flatMap((block) => Option.toArray(parseJson(block)))
    .flatMap(recipeNodes)
    .map(fromRecipeNode)
  return recipes.reduce<Option.Option<PageRecipe>>(
    (best, recipe) => (Option.isSome(best) && weight(best.value) >= weight(recipe) ? best : Option.some(recipe)),
    Option.none()
  )
}
