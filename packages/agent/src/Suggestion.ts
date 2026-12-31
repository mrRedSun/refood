import {
  Amount,
  chefStandardProblems,
  Heat,
  ingredientKey,
  Locale,
  LongText,
  Minutes,
  RecipeContent,
  Servings,
  ShortText
} from "@refood/domain"
import { jsonSchemaOf } from "@refood/mcp-server"
import { Option, Result, Schema } from "effect"
import { Tool } from "effect/ai"

// The chat-only tool that suggests a Recipe and saves nothing. The model names a step's ingredients
// rather than counting them, which it gets right far more often.

export const suggestToolName = "suggest_recipe"

const Name = ShortText
const Quantity = Schema.Finite.annotate({ description: "pieces, grams or millilitres" })
const Unit = Schema.Literals(["g", "ml", "piece"])

const SuggestedIngredient = Schema.Struct({
  name: Name,
  quantity: Quantity,
  unit: Unit.annotate({ description: "piece for what is counted, g for other solids, ml for liquids" }),
  note: Schema.optionalKey(ShortText.annotate({ description: "how to prepare it, such as finely diced" })),
  group: Schema.optionalKey(ShortText.annotate({ description: "such as For the sauce" })),
  optional: Schema.optionalKey(Schema.Boolean),
  substitutes: Schema.optionalKey(Schema.Array(ShortText))
})

const SuggestedStep = Schema.Struct({
  title: ShortText,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(4000)),
  minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
  heat: Schema.optionalKey(Heat),
  doneWhen: LongText.annotate({ description: "how to tell the step is done" }),
  uses: Schema.Array(Schema.Struct({ ingredient: Name, quantity: Quantity })).annotate({
    description: "what goes in at this step, named as in ingredients, in the same unit; empty when nothing does"
  })
})

export const SuggestedRecipe = Schema.Struct({
  title: Name,
  locale: Locale,
  servings: Schema.Int,
  description: LongText,
  prepMinutes: Minutes,
  cookMinutes: Minutes,
  totalMinutes: Minutes,
  equipment: Schema.Array(ShortText).annotate({ description: "tools and pans with their sizes" }),
  ingredients: Schema.Array(SuggestedIngredient),
  steps: Schema.Array(SuggestedStep),
  tips: Schema.optionalKey(Schema.Array(LongText)),
  storage: LongText.annotate({ description: "how to store and reheat it" })
})

export const suggestTool = Tool.dynamic(suggestToolName, {
  description:
    "Shows the Member one complete Recipe as a card, and saves nothing. Call it once for each dish you suggest.",
  parameters: jsonSchemaOf(SuggestedRecipe)
})

const decodeSuggested = Schema.decodeUnknownResult(SuggestedRecipe)
const decodeContent = Schema.decodeUnknownResult(Schema.toType(RecipeContent))
const decodeAmount = Schema.decodeUnknownOption(Amount)
const decodeServings = Schema.decodeUnknownOption(Servings)

/**
 * The model's arguments as the Recipe a card shows, or what to correct: the schema's complaint, an
 * ingredient a step uses but the list lacks, or anything the chef's standard refuses.
 */
export const readSuggestion = (input: unknown): Result.Result<RecipeContent, readonly string[]> => {
  const decoded = decodeSuggested(input, { onExcessProperty: "error" })
  if (Result.isFailure(decoded)) {
    return Result.fail([decoded.failure.message])
  }
  const { ingredients, servings, steps, ...rest } = decoded.success
  const positions = new Map(ingredients.map((ingredient, index) => [ingredientKey(ingredient.name), index]))
  const problems: string[] = []
  const content = decodeContent({
    ...rest,
    servings: Option.getOrUndefined(decodeServings(servings)),
    ingredients: ingredients.map(({ quantity, unit, ...ingredient }) => {
      const amount = decodeAmount({ quantity, unit })
      if (Option.isNone(amount)) {
        problems.push(`"${ingredient.name}" needs an amount above zero.`)
      }
      return { ...ingredient, amount, confidence: Option.none(), grams: Option.none(), nutrition: Option.none() }
    }),
    steps: steps.map(({ minutes, uses, ...step }, index) => ({
      ...step,
      timerSeconds: Option.some(minutes * 60),
      uses: uses.flatMap((use) => {
        const position = positions.get(ingredientKey(use.ingredient))
        if (position === undefined) {
          problems.push(`Step ${String(index + 1)} uses "${use.ingredient}", which is not listed in ingredients.`)
          return []
        }
        const amount = decodeAmount({ quantity: use.quantity, unit: ingredients[position]?.unit })
        return [{ ingredient: position, ...(Option.isSome(amount) ? { amount: amount.value } : {}) }]
      })
    }))
  })
  if (Result.isFailure(content)) {
    return Result.fail([...problems, content.failure.message])
  }
  const all = [...problems, ...chefStandardProblems(content.success)]
  return all.length > 0 ? Result.fail(all) : Result.succeed(content.success)
}

const SavedContent = Schema.Struct({ content: RecipeContent })
const decodeSaved = Schema.decodeUnknownOption(SavedContent)

/** What the chef's own `create_recipe` call must correct. Arguments that do not parse are the tool's to refuse. */
export const createProblems = (input: unknown): readonly string[] =>
  Option.match(decodeSaved(input), {
    onNone: () => [],
    onSome: ({ content }) => chefStandardProblems(content)
  })
