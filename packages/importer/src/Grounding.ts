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

/**
 * Fills a draft's gaps from similar catalogue recipes, best match first: the ingredient names of
 * the first match that has any, and the method of the first that has one. What they contribute is
 * marked as estimated and cites the catalogue recipe in `grounding`. The catalogue is English, so a
 * draft in another language is left as it is, rather than mixing languages in one revision.
 */
export const ground = (draft: ImportDraft, matches: readonly CatalogueRecipe[]): ImportDraft => {
  if (draft.locale !== "en") {
    return draft
  }
  const gaps = gapsOf(draft)
  const contributions = new Map<CatalogueRecipe, GroundingSource["contributed"][number][]>()
  const note = (match: CatalogueRecipe, field: GroundingSource["contributed"][number]) => {
    contributions.set(match, [...(contributions.get(match) ?? []), field])
  }
  let ingredients = draft.ingredients
  let steps = draft.steps
  if (gaps.includes("ingredients")) {
    const match = matches.find((candidate) => ingredientsFrom(candidate).length > 0)
    if (match !== undefined) {
      ingredients = ingredientsFrom(match)
      note(match, "ingredients")
    }
  }
  if (gaps.includes("steps")) {
    const match = matches.find((candidate) => stepsFrom(candidate).length > 0)
    if (match !== undefined) {
      steps = stepsFrom(match)
      note(match, "steps")
    }
  }
  const grounding = [...contributions].map(([match, contributed]): GroundingSource => ({
    catalogueId: match.id,
    title: match.title,
    contributed
  }))
  return { ...draft, ingredients, steps, grounding: [...draft.grounding, ...grounding] }
}
