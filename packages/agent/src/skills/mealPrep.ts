import type { Skill } from "./skill.ts"

export const mealPrep: Skill = {
  id: "mealPrep",
  instructions: `## Batch meal prep and weekly plans
- Cook shared bases once and use them in different meals: a grain, a protein, a roasted tray of vegetables, a sauce.
- Keep the weekend prep short: at most about two hours, with oven and stove working side by side, and give the order of work.
- Fridge life at 4 °C: cooked grains and roasted vegetables 4 days, cooked meat and soups 3 to 4 days, cooked fish 2 days, boiled eggs in shell 7 days. Freeze what will be eaten later, and say what freezes badly (sour cream sauces, boiled potatoes, cucumbers).
- Don't repeat one dinner more than twice a week unless asked.
- Leave out every Member's allergies and dislikes without being asked.
- Read the current WeeklyPlan before changing it, and change only the MealSlots the Member meant.`
}
