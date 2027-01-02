import { Option } from "effect"
import type { ToolOutcome, ToolRun } from "./model/turn.ts"

/** What a tool call does, as the chat names it. New tools fall into `other`. */
export type ToolKind =
  | "recipeRead"
  | "recipeSuggest"
  | "recipeWrite"
  | "recipeDelete"
  | "importRecipe"
  | "planRead"
  | "planWrite"
  | "listWrite"
  | "cartRead"
  | "cartWrite"
  | "notes"
  | "pantryRead"
  | "pantryWrite"
  | "other"

const kinds: Readonly<Record<string, ToolKind>> = {
  get_recipe: "recipeRead",
  list_recipes: "recipeRead",
  search_recipes: "recipeRead",
  list_recipe_revisions: "recipeRead",
  search_foodcom_reference: "recipeRead",
  find_recipe_photos: "recipeRead",
  translate_recipe: "recipeRead",
  suggest_recipe: "recipeSuggest",
  create_recipe: "recipeWrite",
  save_suggestion: "recipeWrite",
  update_recipe: "recipeWrite",
  restore_recipe_revision: "recipeWrite",
  set_recipe_photo: "recipeWrite",
  delete_recipe: "recipeDelete",
  import_recipe: "importRecipe",
  import_recipe_from_url: "importRecipe",
  import_recipe_from_text: "importRecipe",
  import_recipe_from_photo: "importRecipe",
  get_import_job: "importRecipe",
  get_weekly_plan: "planRead",
  get_household_context: "planRead",
  plan_week: "planWrite",
  set_meal_slot: "planWrite",
  mark_meal_slot: "planWrite",
  create_meal_prep: "planWrite",
  change_meal_prep: "planWrite",
  archive_meal_prep: "planWrite",
  delete_meal_prep: "planWrite",
  read_meal_prep: "planRead",
  find_meal_preps: "planRead",
  remove_meal_slot: "planWrite",
  copy_weekly_plan: "planWrite",
  generate_shopping_list: "listWrite",
  update_shopping_list_items: "listWrite",
  silpo_get_cart: "cartRead",
  silpo_compare_cart_with_plan: "cartRead",
  silpo_search_products: "cartRead",
  silpo_get_product_details: "cartRead",
  silpo_sync_cart: "cartWrite",
  update_kitchen_notes: "notes",
  get_pantry: "pantryRead",
  propose_pantry_update: "pantryRead",
  update_pantry: "pantryWrite"
}

/** Whether the card a tool shows says all there is to say of it, so no chip repeats it. */
export const shownByItsCard = (tool: string): boolean =>
  tool === "suggest_recipe" || tool === "create_recipe" || tool === "propose_pantry_update"

export const toolKind = (tool: string): ToolKind => kinds[tool] ?? "other"

/** Which of two runs of one kind speaks for both: one that waits for the Member, then one that worked. */
const telling: Readonly<Record<ToolOutcome, number>> = { refused: 2, succeeded: 1, failed: 0 }

const told = (run: ToolRun): number => Option.match(run.outcome, { onNone: () => -1, onSome: (o) => telling[o] })

/** One run for each kind of work, in the order the kinds were first done. */
export const onePerKind = (runs: readonly ToolRun[]): readonly ToolRun[] => {
  const kept = new Map<ToolKind, ToolRun>()
  for (const run of runs) {
    const before = kept.get(toolKind(run.tool))
    if (before === undefined || told(run) > told(before)) {
      kept.set(toolKind(run.tool), run)
    }
  }
  return [...kept.values()]
}
