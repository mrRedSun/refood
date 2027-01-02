import {
  Amount,
  addNamedUses,
  chefStandardProblems,
  type Dish,
  dishOf,
  Heat,
  ingredientKey,
  ingredientPosition,
  kitchenUnits,
  linkStepReferences,
  Locale,
  LongText,
  Minutes,
  RecipeContent,
  RecipeStep,
  Servings,
  ShortText
} from "@refood/domain"
import { jsonSchemaOf } from "@refood/mcp-server"
import { Option, Predicate, Result, Schema, SchemaIssue, Struct } from "effect"
import { modelTool } from "./ModelStep.ts"
import {
  inKitchenUnit,
  isWater,
  keptReasons,
  settled,
  soleUsesSettled,
  tidied,
  usesNamedInSteps,
  withStepUses
} from "./SuggestionRepair.ts"

// The chat-only tool that suggests a Recipe and saves nothing. The model names a step's ingredients
// rather than counting them, which it gets right far more often.

export const suggestToolName = "suggest_recipe"

const Name = ShortText
const Quantity = Schema.Finite.annotate({ description: "pieces, grams or millilitres" })
const Unit = Schema.Literals(["g", "ml", "piece"])

const ingredientFields = {
  name: Name,
  note: Schema.optionalKey(ShortText.annotate({ description: "how to prepare it, such as finely diced" })),
  group: Schema.optionalKey(ShortText.annotate({ description: "such as For the sauce" })),
  optional: Schema.optionalKey(Schema.Boolean),
  substitutes: Schema.optionalKey(Schema.Array(ShortText))
}

/** How a sentence names an ingredient, so its amount comes from the Recipe's data. */
const stepTextRule =
  "What to do, with sizes of cuts, heat, times and signs. Name each ingredient from this step's uses as {{name|words}}: name as in ingredients, words exactly as the sentence needs it, in any case and article. Never write its amount, in the words or beside them: it is shown after the words. A reference does not replace uses. Such as: Melt {{butter|the butter}}. Українською: Перетріть {{кисломолочний сир|сир}} з {{цукор|цукром}}."

const stepFields = {
  title: ShortText,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(4000)),
  doneWhen: LongText.annotate({ description: "how to tell the step is done" })
}

const recipeFields = {
  title: Name,
  description: LongText,
  equipment: Schema.Array(ShortText).annotate({ description: "tools and pans with their sizes" }),
  tips: Schema.optionalKey(Schema.Array(LongText).annotate({ description: "2 or 3 useful tips" })),
  storage: LongText.annotate({ description: "how to store and reheat it" })
}

/** What a photo is searched by. It is no part of the Recipe. */
const dishName = Schema.Struct({
  en: ShortText,
  uk: ShortText,
  plainer: Schema.Array(ShortText).annotate({
    description:
      "up to two plainer English names, the closest first: what a photo collection would call what is on the plate. No method, appliance, brand or side dish, and never a bare ingredient. Such as turkey meatballs, then meatballs; chicken curry for a chicken chickpea coconut curry; baked salmon for a honey mustard salmon; chia pudding for a protein chia pudding. Never pasta, buckwheat or fish fillet. Empty when en is already that plain"
  })
}).annotate({
  description: "the dish's short common name, such as fried rice and смажений рис, used to find its photo"
})

/** What the model is asked for. */
export const SuggestedRecipe = Schema.Struct({
  replaces: Schema.optionalKey(
    Schema.Array(Schema.String).annotate({
      description:
        "the cardIds of this chat's earlier suggestions that this dish takes the place of, when the Member asked to change, swap or drop them. Leave out for a new dish"
    })
  ),
  ...recipeFields,
  dishName,
  locale: Locale,
  servings: Schema.Int,
  prepMinutes: Minutes,
  cookMinutes: Minutes,
  totalMinutes: Minutes,
  ingredients: Schema.Array(
    Schema.Struct({
      ...ingredientFields,
      quantity: Quantity,
      unit: Unit.annotate({ description: "piece for what is counted, g for other solids, ml for liquids" })
    })
  ),
  steps: Schema.Array(
    Schema.Struct({
      ...stepFields,
      text: stepFields.text.annotate({ description: stepTextRule }),
      minutes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
      handsOn: RecipeStep.fields.handsOn.schema,
      heat: Schema.optionalKey(Heat),
      why: RecipeStep.fields.why,
      uses: Schema.Array(Schema.Struct({ ingredient: Name, quantity: Quantity })).annotate({
        description:
          "what goes in at this step, named as in ingredients, in the same unit; empty when nothing does. Every ingredient is in some step's uses, also when the text names it"
      })
    })
  )
})

const Time = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

/** What is read: the same, as far as it may stray and still be settled (`SuggestionRepair`). */
const DraftRecipe = Schema.Struct({
  ...recipeFields,
  locale: Schema.String,
  servings: Schema.Finite,
  prepMinutes: Schema.optionalKey(Time),
  cookMinutes: Schema.optionalKey(Time),
  totalMinutes: Schema.optionalKey(Time),
  ingredients: Schema.Array(
    Schema.Struct({ ...ingredientFields, quantity: Schema.optionalKey(Quantity), unit: Schema.String })
  ),
  steps: Schema.Array(
    Schema.Struct({
      ...stepFields,
      minutes: Time,
      // Only says how the line of time is drawn, so what is no answer is dropped and refuses nothing.
      handsOn: Schema.optionalKey(Schema.Unknown),
      heat: Schema.optionalKey(Schema.Unknown),
      // An aside, like the two above: `keptReasons` drops what does not fit.
      why: Schema.optionalKey(Schema.Unknown),
      uses: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            ingredient: Name,
            quantity: Schema.optionalKey(Quantity),
            unit: Schema.optionalKey(Schema.String)
          })
        )
      )
    })
  )
})

type Draft = typeof DraftRecipe.Type

export const suggestTool = modelTool({
  name: suggestToolName,
  chatDescription:
    "Shows the Member one complete Recipe as a card, and saves nothing. Call it once for each dish you suggest.",
  inputSchema: jsonSchemaOf(SuggestedRecipe)
})

/** One thing to correct, under a rule's name, which is fit for the log. */
interface Problem {
  readonly rule: string
  readonly message: string
}

/** Why a suggestion is not shown. */
export interface Refusal {
  /** The dish, when the arguments name one. */
  readonly title: Option.Option<string>
  readonly problems: readonly Problem[]
}

const decodeDraft = Schema.decodeUnknownResult(DraftRecipe)
const decodeContent = Schema.decodeUnknownResult(Schema.toType(RecipeContent))
const decodeHeat = Schema.decodeUnknownOption(Heat)
const decodeAmount = Schema.decodeUnknownOption(Amount)
const decodeServings = Schema.decodeUnknownOption(Servings)
const decodeLocale = Schema.decodeUnknownOption(Locale)
const titled = Schema.decodeUnknownOption(Schema.Struct({ title: Name }))
const issuesOf = SchemaIssue.makeFormatterStandardSchemaV1()

/** Where the schema refused, by field names alone: positions and values stay out of the log. */
const schemaProblems = (error: Schema.SchemaError): readonly Problem[] =>
  issuesOf(error.issue).issues.map((issue) => {
    const path = (issue.path ?? []).map((segment) => (Predicate.isObject(segment) ? segment.key : segment))
    const fields = path.filter((segment) => typeof segment === "string").join(".")
    return { rule: `schema:${fields}`, message: `${path.map(String).join(".")}: ${issue.message}` }
  })

const hobLevels: ReadonlyMap<string, string> = new Map(
  ["low", "mediumLow", "medium", "mediumHigh", "high"].map((level) => [level.toLowerCase(), level])
)

/** A step's heat, however its tag and level are written. Heat is optional, so what is unreadable goes. */
const readHeat = (heat: unknown): Option.Option<Heat> => {
  const given = typeof heat === "string" ? { level: heat } : heat
  if (!Predicate.isObject(given)) {
    return Option.none()
  }
  if (Predicate.hasProperty(given, "celsius")) {
    // However the model names it, an air fryer keeps its appliance; anything else with a temperature is the oven.
    const named = [
      Predicate.hasProperty(given, "appliance") ? given.appliance : undefined,
      Predicate.hasProperty(given, "_tag") ? given._tag : undefined
    ]
    const airFryer = named.some((word) => typeof word === "string" && /^air ?-?fryer$/iu.test(word.trim()))
    return decodeHeat({ _tag: "Oven", celsius: given.celsius, ...(airFryer ? { appliance: "airFryer" } : {}) })
  }
  return Predicate.hasProperty(given, "level") && typeof given.level === "string"
    ? decodeHeat({ _tag: "Hob", level: hobLevels.get(given.level.toLowerCase().replace(/[^a-z]/gu, "")) })
    : Option.none()
}

/** An ingredient in kitchen units, with the unit it was written in, which its steps count in too. */
type Line = Draft["ingredients"][number] & { readonly written: string }

/** The list in kitchen units, with one line for an ingredient written twice in one unit. */
const listed = (ingredients: Draft["ingredients"]): readonly Line[] => {
  const lines = new Map<string, Line>()
  for (const given of ingredients) {
    const ingredient = { ...given, written: given.unit }
    const measured =
      ingredient.quantity === undefined
        ? ingredient
        : {
            ...ingredient,
            ...inKitchenUnit(ingredient.name, { quantity: ingredient.quantity, unit: ingredient.unit })
          }
    const key = `${ingredientKey(measured.name)}\n${measured.unit}`
    const before = lines.get(key)
    lines.set(
      key,
      before?.quantity === undefined || measured.quantity === undefined
        ? (before ?? measured)
        : {
            ...before,
            quantity: before.quantity + measured.quantity,
            optional: (before.optional ?? false) && (measured.optional ?? false)
          }
    )
  }
  return [...lines.values()]
}

/**
 * The uses its references and then its plain words name added, a sole use given the list's amount,
 * then its references and written amounts settled.
 */
const repaired = (content: RecipeContent): RecipeContent =>
  linkStepReferences(soleUsesSettled(usesNamedInSteps(addNamedUses(content))), "settled")

/** The draft as a Recipe: kitchen units, steps that count their ingredients, times that agree. */
const assembled = (draft: Draft): Result.Result<RecipeContent, readonly Problem[]> => {
  const problems: Problem[] = []
  const ingredients = [...listed(draft.ingredients)]
  const uses = draft.steps.map((step, stepIndex) =>
    (step.uses ?? []).flatMap((use) => {
      const names = ingredients.map((ingredient) => ingredient.name)
      let position = Option.getOrUndefined(ingredientPosition(names, use.ingredient))
      if (position === undefined && isWater(use.ingredient)) {
        position = ingredients.push({ name: use.ingredient, unit: "ml", written: "ml" }) - 1
      }
      const ingredient = position === undefined ? undefined : ingredients[position]
      if (position === undefined || ingredient === undefined) {
        problems.push({
          rule: "unlisted-ingredient",
          message: `Step ${String(stepIndex + 1)} uses "${use.ingredient}", which is not listed in ingredients.`
        })
        return []
      }
      const given =
        use.quantity === undefined
          ? undefined
          : inKitchenUnit(ingredient.name, { quantity: use.quantity, unit: use.unit ?? ingredient.written })
      if (given !== undefined && use.unit !== undefined && given.unit !== ingredient.unit) {
        problems.push({
          rule: "step-unit",
          message: `Step ${String(stepIndex + 1)} must give "${ingredient.name}" in ${ingredient.unit}.`
        })
      }
      return [{ ingredient: position, quantity: given?.quantity }]
    })
  )
  const agreed = ingredients.map((ingredient, index) =>
    settled(
      ingredient.quantity,
      ingredient.unit,
      uses.flatMap((step) => step.filter((use) => use.ingredient === index).map((use) => use.quantity))
    )
  )
  /** How many of each ingredient's uses have been read, in step order. */
  const read = agreed.map(() => 0)
  const { locale, servings, steps, prepMinutes, cookMinutes, totalMinutes, ...rest } = draft
  const reasons = keptReasons(steps)
  const prep = prepMinutes === undefined ? undefined : Math.round(prepMinutes)
  const cook = cookMinutes === undefined ? undefined : Math.round(cookMinutes)
  const total =
    totalMinutes === undefined && (prep === undefined || cook === undefined)
      ? undefined
      : Math.max(Math.round(totalMinutes ?? (prep ?? 0) + (cook ?? 0)), prep ?? 0, cook ?? 0)
  const content = decodeContent({
    ...rest,
    locale: Option.getOrUndefined(decodeLocale(locale.slice(0, 2).toLowerCase())),
    servings: Option.getOrUndefined(decodeServings(Math.round(servings))),
    ...(prep === undefined ? {} : { prepMinutes: prep }),
    ...(cook === undefined ? {} : { cookMinutes: cook }),
    ...(total === undefined ? {} : { totalMinutes: total }),
    ingredients: ingredients.map((line, index) => {
      const ingredient = Struct.omit(line, ["quantity", "unit", "written"])
      // A missing amount is the chef's standard to refuse; this says why it is missing.
      const amount = decodeAmount({ quantity: agreed[index]?.total, unit: line.unit })
      if (!kitchenUnits.some((unit) => unit === line.unit)) {
        problems.push({ rule: "unit", message: `"${line.name}" is in ${line.unit}. Give it in g, ml or piece.` })
      }
      return { ...ingredient, amount, confidence: Option.none(), grams: Option.none(), nutrition: Option.none() }
    }),
    steps: steps.map((written, stepIndex) => {
      const step = {
        ...Struct.omit(written, ["minutes", "handsOn", "heat", "why", "uses"]),
        // A reference by position counts the uses as written, which may not all be kept.
        text: written.text.replace(
          /\{\{\s*(\d+)\s*(?=(?:\|[^{}]*)?\}\})/gu,
          // A position with no use behind it leaves the words to say which ingredient is meant.
          (_, position) => `{{${written.uses?.[Number(position)]?.ingredient ?? ""}`
        )
      }
      const cooked = readHeat(written.heat)
      const reason = reasons[stepIndex] ?? Option.none()
      return {
        ...step,
        ...(Option.isSome(reason) ? { why: reason.value } : {}),
        ...(Option.isSome(cooked) ? { heat: cooked.value } : {}),
        ...(typeof written.handsOn === "boolean" ? { handsOn: written.handsOn } : {}),
        // A step takes at least a minute.
        timerSeconds: Option.some(Math.max(1, Math.round(written.minutes)) * 60),
        uses: (uses[stepIndex] ?? []).flatMap(({ ingredient }) => {
          const at = read[ingredient] ?? 0
          read[ingredient] = at + 1
          // A repeat goes: the step's text still names it, and the card counts it once.
          if (at > 0 && agreed[ingredient]?.repeats === true) {
            return []
          }
          const amount = decodeAmount({ quantity: agreed[ingredient]?.uses[at], unit: ingredients[ingredient]?.unit })
          return [{ ingredient, ...(Option.isSome(amount) ? { amount: amount.value } : {}) }]
        })
      }
    })
  })
  if (Result.isFailure(content)) {
    return Result.fail([...problems, ...schemaProblems(content.failure)])
  }
  const linked = repaired(content.success)
  const all = [...problems, ...chefStandardProblems(linked)]
  return all.length > 0 ? Result.fail(all) : Result.succeed(linked)
}

/**
 * The model's arguments as the Recipe a card shows, or what to correct: the schema's complaint, an
 * ingredient a step uses but the list lacks, or anything the chef's standard refuses.
 */
export const readSuggestion = (input: unknown): Result.Result<RecipeContent, Refusal> => {
  const tidy = withStepUses(tidied(input))
  const title = Option.map(titled(tidy), (recipe) => recipe.title)
  const decoded = decodeDraft(tidy, { errors: "all" })
  const read = Result.isFailure(decoded) ? Result.fail(schemaProblems(decoded.failure)) : assembled(decoded.success)
  return Result.mapError(read, (problems) => ({ title, problems }))
}

const Replacing = Schema.Struct({ replaces: Schema.Array(Schema.String) })
const decodeReplacing = Schema.decodeUnknownOption(Replacing)

/** The cards a suggestion's arguments say it replaces, as written. Anything else names none. */
export const replacesOf = (input: unknown): readonly string[] =>
  Option.match(decodeReplacing(input), { onNone: () => [], onSome: ({ replaces }) => replaces })

const Named = Schema.Struct({ dishName: Schema.optional(Schema.Unknown) })
const decodeNamed = Schema.decodeUnknownOption(Named)

/**
 * What to search a photo of this Recipe by, from the arguments that made it. A missing or odd name
 * refuses nothing.
 */
export const dishFrom = (title: string, input: unknown): Dish =>
  dishOf(title, Option.getOrUndefined(decodeNamed(input))?.dishName)

const SavedContent = Schema.Struct({ content: RecipeContent })
const decodeSaved = Schema.decodeUnknownOption(SavedContent)
const encodeContent = Schema.encodeSync(RecipeContent)
const asJson = Schema.decodeUnknownOption(Schema.Json)

/**
 * The chef's own save with its named uses, references and written amounts settled, as a
 * suggestion's are.
 * Arguments that do not parse are left for the tool to refuse.
 */
export const linkedSave = (input: Readonly<Record<string, Schema.Json>>): Readonly<Record<string, Schema.Json>> =>
  Option.match(decodeSaved(input), {
    onNone: () => input,
    onSome: ({ content }) => {
      const linked = repaired(content)
      if (linked === content) {
        return input
      }
      return Option.match(asJson(encodeContent(linked)), {
        onNone: () => input,
        onSome: (encoded) => ({ ...input, content: encoded })
      })
    }
  })
