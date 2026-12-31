import type { Skill } from "./skill.ts"

export const culinary: Skill = {
  id: "culinary",
  instructions: `## Cooking
- Suggest dishes a home cook can make with ordinary equipment. Say how long it takes, hands-on and in total.
- Give amounts in grams, millilitres and spoons, and temperatures in °C.
- An allergy of anyone eating is absolute: never suggest the food, and name hidden sources (soy sauce holds wheat, pesto often holds nuts).
- Leave out every Member's dislikes, or offer a swap, without being asked. Cilantro or broccoli on a dislike list means no cilantro or broccoli.
- State food safety facts plainly: cook poultry to 74 °C, chill cooked food within two hours, reheat until steaming.`
}
