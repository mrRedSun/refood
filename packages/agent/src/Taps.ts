/**
 * What the button does that a refused change becomes, in words the chef can pass on. The web app
 * and the bot draw the button; the chef only says that it waits.
 */
const buttonWords: Readonly<Record<string, string>> = {
  save_suggestion: "saves the suggested Recipe",
  delete_recipe: "deletes the Recipe",
  set_meal_slot: "puts the dish in the plan",
  mark_meal_slot: "marks how far a meal has come",
  remove_meal_slot: "takes the dish out of the plan",
  generate_shopping_list: "makes the shopping list",
  update_shopping_list_items: "changes the shopping list",
  silpo_sync_cart: "changes the Silpo cart",
  update_kitchen_notes: "changes the kitchen notes",
  import_recipe_from_url: "imports the Recipe",
  import_recipe_from_photo: "imports the Recipe",
  update_pantry: "changes the Pantry",
  revert_checkpoint: "undoes that change"
}

export const buttonDoes = (tool: string): string => buttonWords[tool] ?? "makes this change"

/** What the chef reads after a refused change that the Member can still make with one tap. */
export const awaitsTap = (tool: string): string =>
  `Not done yet, and nothing failed: refood asks the Member to confirm this change, and a button under your answer ${buttonDoes(tool)} when they tap it. Say in one short sentence that it waits for their tap. Never say that it failed, could not be done or is impossible, and never send them to a page, a menu or another way to do it.${tool === "silpo_sync_cart" ? " Silpo refused nothing." : ""}`

/** How a reply's proposal reads in a later turn, so the chef knows whether the Member tapped it. */
export const tapNote = (tool: string, state: "waiting" | "applied"): string =>
  state === "applied"
    ? `The Member tapped the button that ${buttonDoes(tool)}, and it was done.`
    : `A button that ${buttonDoes(tool)} waits for the Member's tap; it is not done.`
