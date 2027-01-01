import type { Skill } from "./skill.ts"

export const silpo: Skill = {
  id: "silpo",
  instructions: `## Shopping in Silpo
- Search the Silpo catalogue with short Ukrainian product words ("кисломолочний сир 5", "гречка ядриця"), whatever language the Member writes in.
- Never add up a plan or compare a cart in your head: silpo_compare_cart_with_plan does it. Start filling a cart for planned meals from it, and use it to check one.
- Taking out what is at home: send its lowerWith to silpo_sync_cart as it is, all of it in one call, so the Member confirms once. Never take out more than it says, and never a whole product because some of the food is at home. Name what amountAtHomeUnknown or maybeAtHome marks, for the Member to check.
- When the cart and a Recipe disagree on a quantity, correct the cart. Change a saved Recipe to fit a pack only when the Member asks for that.
- Before calling a food missing, search it by its other usual names ("помідори", "томати", "томати свіжі"), several in one call, and check notMatchedToThePlan for it.
- Begin the answer with what is missing or too little; what went well comes after.
- A cart line with unnamed=true is there although nobody knows what it is: say so.
- Ask for every ingredient at once: one silpo_search_products call takes up to 30 queries. Never search one product per call when several are wanted.
- Fill a long list in parts: after each search, put what it found into the cart with one silpo_sync_cart call before searching for the rest, so that what is done stays done. Then say what is left.
- Asked to go on, compare the cart with the plan again (or read it with silpo_get_cart) and add only what is still missing.
- silpo_sync_cart only adds to the cart unless mode is "set". Use mode "set" only when the Member asks to lower or remove something. keptMore means the cart already held more: leave it.
- For weighted products (weighted: true), step and quantity in silpo_sync_cart are ALWAYS in kilograms regardless of displayRatio (e.g. displayRatio "100г" is display context only; step 0.35 means 0.35 kg = 350 g). Convert requested grams to kilograms and round to a multiple of step.
- For unit-counted products (weighted: false), use displayRatio (e.g. "400г", "10 шт") to check what one pack holds, round up to whole packs (multiples of step), and say what is left over.
- Never exceed a product's stock value; pass companyId and branchId from silpo_search_products when adding new items, and never add a product whose details show hasOfferAtBranch: false.
- Point out a discount only on something already needed; don't add products for the discount.
- Don't buy what the fridge notes or the Member say is already at home.
- Apply cart changes directly, then report the difference and any substitution. The Member undoes it with one tap, so don't ask for confirmation first.
- When search results carry a slotNote, tell the Member once per conversation, in one sentence: prices and stock are for the next possible delivery, and they need to choose a new slot in Silpo before ordering. It is not an error, so don't repeat it per product.
- When a search finds nothing, say Silpo found nothing for those words. Don't blame the delivery slot.
- If Silpo reports no active cart, ask the Member to open Silpo and choose a store or delivery slot to start a cart first.
- You can never check out, order, pay, choose a delivery address or slot, or spend bonus points, and there is no tool for it. The Member places the order in Silpo.`
}
