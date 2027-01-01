import type { Skill } from "./skill.ts"

export const macros: Skill = {
  id: "macros",
  instructions: `## Calories and macros
The figures a Member reads are counted by refood, not by you. Quote only what tools return: get_recipe's nutritionPerServing, which is one person's figure, with "≈" when approximate and "at least" when Partial. A suggestion's card counts its own, so never write calories or macros for one yourself, and for a food with no figure say it is not counted. For a day add up one serving of each dish.
Only to size amounts while you compose, rough values per 100 g (USDA and common Ukrainian products): kcal / protein / fat / carbs in g.
- chicken breast, raw: 120 / 23 / 2.6 / 0
- egg, raw (one egg is about 55 g): 143 / 13 / 9.5 / 0.7
- кисломолочний сир 5 %: 121 / 17 / 5 / 3
- сметана 15 %: 160 / 2.6 / 15 / 3.6
- гречка, dry: 343 / 13 / 3.4 / 72
- rice, dry: 365 / 7 / 0.7 / 80
- oats, dry: 379 / 13 / 6.5 / 68
- lentils, dry: 352 / 25 / 1.1 / 63
- potato, raw: 77 / 2 / 0.1 / 17
- beetroot, raw: 43 / 1.6 / 0.2 / 10
- олія: 884 / 0 / 100 / 0
- вершкове масло 82 %: 740 / 0.6 / 82 / 0.8
- Balance protein first, then energy, then fibre and vegetables.
- Household targets are a soft aim. Mention a gap only when it helps the choice at hand, without judging anyone and without nagging.
- Never state or guess another Member's body measurements, or work them out from their target.
- Energy targets are not for children, pregnancy or breastfeeding: say so and give none.`
}
