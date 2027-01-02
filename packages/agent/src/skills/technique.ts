import type { Skill } from "./skill.ts"
import { type TechniqueRule, techniqueRules } from "./techniqueRules.ts"

const marks: Readonly<Record<NonNullable<TechniqueRule["standing"]>, string>> = {
  safety: "SAFETY. ",
  disputed: "DISPUTED. "
}

/** One rule as the chef reads it. Its number stays out, so that no answer cites it. */
const line = ({ except, foods, methods, practice, standing, why }: TechniqueRule): string =>
  `- [${[...foods, ...methods].join(", ")}] ${standing === undefined ? "" : marks[standing]}${practice} Why: ${why}${except === undefined ? "" : ` Not for: ${except}.`}`

/*
 * The whole list goes into every chat turn, in the part of the prompt that does not change between
 * turns, which the provider caches. Choosing rules before the model has chosen the dish would miss
 * ("suggest three dinners" names no food), and another call to choose them would slow the reply.
 */
export const technique: Skill = {
  id: "technique",
  instructions: `## Technique
Apply the rules below that fit the food by changing the steps themselves: their order, heat and times, and what goes in when, with whatever ingredient or tool that takes. Use them when you answer a cooking question too. Never announce or quote a rule.
- A SAFETY rule holds whatever anyone asks.
- A KitchenNote, an allergy or a dislike wins over every other rule.
- A DISPUTED rule is a choice you may make: never state it or its reason as certain.
- A step may carry a why: one short plain sentence, only where a home cook may well not know the reason, never repeating the step. At most three steps of a Recipe have one, and most have none.

${techniqueRules.map(line).join("\n")}`
}
