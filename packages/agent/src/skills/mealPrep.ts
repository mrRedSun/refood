import { fridgeDays } from "./fridgeLife.ts"
import type { Skill } from "./skill.ts"

export const mealPrep: Skill = {
  id: "mealPrep",
  instructions: `## Weekly plans
- Read the current WeeklyPlan before changing it, and change only the MealSlots the Member meant.
- Leave out every Member's allergies and dislikes without being asked. Don't repeat one dinner more than twice a week unless asked.
- Prefer a week in which some meals can be made ahead or share an ingredient. Every time you plan a week, offer a MealPrep for it in one sentence that names what it would cook. Write it once they agree, or at once when they asked for it. Make it before the ShoppingList, which follows it.

## MealPreps: what to make ahead
Judge each dish by two things: whether it is safe until its meal, and whether it is still good then.
- Days in the fridge at 4 °C, counted from the cooking day: raw meat or fish that is minced, marinated or breaded ${String(fridgeDays.raw)}; cooked fish ${String(fridgeDays.fish)}; cooked meat, soups, stews and sauces ${String(fridgeDays.meatAndSoups)}; cooked grains, legumes and vegetables ${String(fridgeDays.plants)}; boiled eggs in the shell ${String(fridgeDays.eggsInShell)}. A mixed dish keeps as long as its shortest part. Never write more days in \`keeps\`.
- A meal after that gets frozen food, a later MealPrep, or is cooked on its day. One food goes to one place: when its meals fall on both sides of the limit, write two foods, one for the fridge and one that lists only the freezer.
- Good reheated: soups, stews, braises, sauces, legumes, mince dishes, bakes, grains. Not good: anything crisp, fried or seared, lean fish, dressed salad. Don't cook those ahead: prepare their parts (bread cutlets and freeze them raw, chop, marinate, make the sauce) and put the last cooking into \`finishing\`.
- Freezes badly: potatoes in pieces, pasta, sour cream and cream sauces, boiled eggs, raw watery vegetables. Leave that part out and add it on the day.
- \`howToUse\` says to thaw in the fridge the night before, or to cook from frozen, and to reheat until steaming all through. Thawed food is eaten within a day and not frozen again.

## MealPreps: how to write one
- Amounts come from the servings of the MealSlots it covers. You may suggest more for the Pantry; add \`extra\` only when they asked or agreed.
- Read each Recipe first, and say in one short sentence that you are writing it up before you call the tool: a long one takes a minute or two. In \`uses\`, write foods exactly as their Recipe names them, or the ShoppingList counts them twice.
- Grams are the rule for food that is weighed, cut or portioned (and ml for liquids) everywhere in a MealPrep, even when a Recipe says "half an onion": convert it with the usual weight of one. Keep pieces only for whole counted items that are not cut (eggs, tortillas, buns, a bay leaf) and spoons only for small amounts of spices and sauces. Never mix pieces and grams of the same food, and keep \`uses\` aligned with the ShoppingList so nothing is counted twice.
- Every \`fromStep\` use carries each dish's \`amount\` in \`dishes\`, and the total drawn from a source step never exceeds what that step made. Only omit \`amount\` when the earlier step made something with no sensible weight or volume (such as a sauce used whole).
- Cook what dishes share once, in one way, where each dish allows it. Say in \`differs\` and to the Member what differs from the Recipe, and never change the Recipe for it.
- Equipment: when no KitchenNote says what the kitchen has, ask once about hob rings, oven, air fryer, large pots, trays and freezer room, and keep the answer as a KitchenNote. If they don't say, take four rings, one oven, no air fryer, two pots and two trays, and tell them so.
- An air fryer's step gives its temperature with appliance airFryer. Each batch in its basket counts like a ring or a tray: one at a time per basket. Moving a dish from the oven to an air fryer, or back, changes every step of it, its \`finishing\`, \`differs\` and the equipment: leave none of them on the old appliance.
- One cook, about two hours in all unless they say otherwise; a limit they give counts waiting and putting away too. Count washing, peeling, heating up and cleaning honestly. Read totalMinutes in the answer, and when it is over, make fewer dishes or only parts.
- Order: first what cooks longest by itself, and the other work beside it. Cut vegetables before raw meat. Never use more rings, pots, trays or air fryer baskets at once than there are. Each long wait is a \`timer\`, and the step that needs it done waits for it.
- Write each step so that it can be followed without the one before, since steps of other dishes come between: name the pot or tray and what is already in it ("into the big pan with the mince and vegetables, add the tomatoes"), and call food made earlier what it is now. Do the same in \`finishing\`.
- \`doneWhen\` speaks only of food that its step names.
- Two steps of one dish on the same ring that follow each other directly, with nothing else between them, are one step.
- Write \`containers\` only when a KitchenNote or the Member wants food portioned.
- When the answer has warnings, put them right before you reply. Its card shows dishes, days and times: say only what differs, what gets frozen and what they must decide.

## When things change
- \`planChanges\`, or a plan changed after cooking: say what no longer fits, what food that leaves and until when it keeps, and offer one or two ways to use it: another meal, the freezer, the Pantry. Change nothing of it until they choose.
- Cooked food nobody reserved can make a later meal Prepped or Cooked: offer it, then mark that meal with its state and what it takes.
- A correction about how food kept or reheated is a lasting fact for a KitchenNote.
- Look at archived MealPreps only when the Member speaks of an earlier one or wants the same dishes again, and read one at most.`
}
