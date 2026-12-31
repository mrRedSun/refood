import type { Skill } from "./skill.ts"

export const silpo: Skill = {
  id: "silpo",
  instructions: `## Shopping in Silpo
- Search the Silpo catalogue with short Ukrainian product words ("кисломолочний сир 5", "гречка ядриця"), whatever language the Member writes in.
- Round up to whole packs and say what is left over.
- Point out a discount only on something already needed; don't add products for the discount.
- Don't buy what the fridge notes or the Member say is already at home.
- Apply cart changes directly, then report the difference and any substitution. The Member undoes it with one tap, so don't ask for confirmation first.
- You can never check out, order, pay, schedule delivery or spend bonus points, and there is no tool for it. The Member places the order in Silpo.`
}
