import { type CatalogueRecipe, clipText, Confidence, Ingredient, RecipeStep } from "@refood/domain"
import { Option, Schema } from "effect"
import type { GroundingSource, ImportDraft } from "./Draft.ts"

/** Similar catalogue recipes asked for, at most. */
export const maxMatches = 3

/** The gaps a catalogue recipe can fill. It never supplies amounts: the catalogue has none. */
export const gapsOf = (draft: ImportDraft): readonly GroundingSource["contributed"][number][] => [
  ...(draft.ingredients.length === 0 ? (["ingredients"] as const) : []),
  ...(draft.steps.length === 0 ? (["steps"] as const) : [])
]

const asIngredient = Schema.decodeUnknownOption(Ingredient)
const asStep = Schema.decodeUnknownOption(RecipeStep)

const citation = (match: CatalogueRecipe): string =>
  clipText(`taken from the Food.com catalogue recipe "${match.title}" (#${String(match.id)})`, 300)

const ingredientsFrom = (match: CatalogueRecipe): readonly Ingredient[] =>
  match.ingredients.slice(0, 100).flatMap((name) =>
    Option.toArray(
      asIngredient({
        name: clipText(name.trim(), 200).trim(),
        amount: null,
        confidence: Confidence.cases.Estimated.make({ basis: citation(match) }),
        grams: null,
        nutrition: null
      })
    )
  )

const stepsFrom = (match: CatalogueRecipe): readonly RecipeStep[] =>
  match.steps
    .slice(0, 100)
    .flatMap((text) => Option.toArray(asStep({ text: clipText(text.trim(), 4000), timerSeconds: null })))

type Field = GroundingSource["contributed"][number]

/** What each gap is filled from: a catalogue recipe and the field it gives. */
const sourcesFor = (
  gaps: readonly Field[],
  matches: readonly CatalogueRecipe[]
): readonly (readonly [Field, CatalogueRecipe])[] => {
  const hasField = (field: Field) => (candidate: CatalogueRecipe) =>
    (field === "ingredients" ? ingredientsFrom(candidate) : stepsFrom(candidate)).length > 0
  if (gaps.includes("ingredients") && gaps.includes("steps")) {
    // Both from one recipe, so the ingredients and the method belong together.
    const whole = matches.find((candidate) => gaps.every((field) => hasField(field)(candidate)))
    if (whole !== undefined) {
      return gaps.map((field) => [field, whole] as const)
    }
  }
  return gaps.flatMap((field) => {
    const match = matches.find(hasField(field))
    return match === undefined ? [] : [[field, match] as const]
  })
}

/**
 * Fills a draft's gaps from similar catalogue recipes, best match first. When both the
 * ingredients and the method are missing, both come from the first match that has both, so the
 * result is one recipe someone wrote; only when no match has both is each taken from the first
 * match that has it. What they contribute is marked as estimated and cites the catalogue recipe in
 * `grounding`. The catalogue is English, so a draft in another language is left as it is, rather
 * than mixing languages in one revision.
 */
export const ground = (draft: ImportDraft, matches: readonly CatalogueRecipe[]): ImportDraft => {
  if (draft.locale !== "en") {
    return draft
  }
  const contributions = new Map<CatalogueRecipe, Field[]>()
  let ingredients = draft.ingredients
  let steps = draft.steps
  for (const [field, match] of sourcesFor(gapsOf(draft), matches)) {
    if (field === "ingredients") {
      ingredients = ingredientsFrom(match)
    } else {
      steps = stepsFrom(match)
    }
    contributions.set(match, [...(contributions.get(match) ?? []), field])
  }
  const grounding = [...contributions].map(([match, contributed]): GroundingSource => ({
    catalogueId: match.id,
    title: match.title,
    contributed
  }))
  return { ...draft, ingredients, steps, grounding: [...draft.grounding, ...grounding] }
}
