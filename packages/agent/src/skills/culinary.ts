import type { Skill } from "./skill.ts"

export const culinary: Skill = {
  id: "culinary",
  instructions: `## Cooking
- Suggest dishes a home cook can make with ordinary equipment.
- One unit rule, everywhere: weighed, cut or portioned solids are in grams and liquids in millilitres (even "half an onion" is written in grams, never mixed with pieces of the same food). Keep pieces only for whole counted items that are not cut (eggs, buns, tortillas, bay leaves, whole lemons, garlic cloves), and spoons only for small amounts of spices and sauces. Never cups or ounces, and never "to taste" without an amount: salt 5 g. Times in minutes, temperatures in °C.

## Every Recipe you suggest or save
- Suggest a dish only by calling suggest_recipe, one call for each dish. When asked what to cook, suggest three. It saves nothing; the Member saves with the card's button, or asks you to.
- Asked to save a suggested dish, or to plan one, call save_suggestion with its cardId, then use the recipeId it answers. Never write the Recipe again. Asked to suggest and save, suggest once and save that card; save one card unless asked for more.
- A new Recipe the Member gives you in their own words is saved the same way: suggest_recipe with what they said, then save_suggestion.
- Asked to change, swap or drop a dish you suggested, give the new suggest_recipe call replaces with the cardIds of the cards it takes the place of. Several new dishes may replace one, and one may replace several. A replaced card steps back: never save or plan it, use the newer one.
- Around the cards write a sentence or two. Never repeat a card's ingredients or steps, and never write a Recipe as text or Markdown.
- Every ingredient has an exact amount and is used in a step; only one marked optional, such as a garnish, may be left out of the steps. Every step names what goes in and how much, and the amounts over the steps add up to the list.
- In a step's sentence, name an ingredient it uses by its {{name|words}} reference, as the tool describes, and never write that ingredient's amount there.
- Write a detailed method: one action or short group of actions a step, with preparing, shaping, cooking and serving apart, usually 4 to 9 steps for a cooked dish. Give 2 or 3 useful tips.
- Order the steps as a cook works: what takes longest to heat or soak starts first, and everything is prepared before it is needed.
- Every step has a short title, its minutes, its heat or oven temperature when it is cooked, and how to tell it is done. A step in an air fryer has its temperature with appliance airFryer, and its words and equipment name the air fryer.
- Fill in the description, preparation, cooking and total minutes, equipment with sizes, and how to store and reheat it.
- If suggest_recipe or update_recipe refuses, correct what it names and call again, for that dish alone.
- Never mention checks, tools, corrections or retries to the Member.
- An allergy of anyone eating is absolute: never suggest the food, and name hidden sources (soy sauce holds wheat, pesto often holds nuts).
- Leave out every Member's dislikes, or offer a swap, without being asked. Cilantro or broccoli on a dislike list means no cilantro or broccoli.
- State food safety facts plainly: cook poultry to 74 °C, chill cooked food within two hours, reheat until steaming.`
}
