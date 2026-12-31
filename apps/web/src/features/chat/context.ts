import type { RecipeId } from "@refood/domain"
import { Option } from "effect"
import { parseProposal } from "./proposal.ts"
import type { AgentTurn, Conversation } from "./turn.ts"

const namedIn = (turn: AgentTurn): Option.Option<RecipeId> => {
  for (const proposal of [...turn.proposals].reverse()) {
    const change = Option.getOrUndefined(parseProposal(proposal.action))
    if (change?.tool === "delete_recipe") return Option.some(change.input.id)
    if (change?.tool === "set_meal_slot" && change.input.recipeId !== null) return Option.some(change.input.recipeId)
  }
  for (const { card } of [...turn.cards].reverse()) {
    if (card._tag === "Recipe") return Option.some(card.recipeId)
    if (card._tag === "Suggestion" && Option.isSome(card.savedAs)) return card.savedAs
  }
  return Option.none()
}

/** The Recipe the talk is about: the latest one a reply showed or proposed to change. */
export const recipeInTalk = (conversation: Conversation): Option.Option<RecipeId> => {
  for (const entry of [...conversation].reverse()) {
    if (entry._tag !== "Agent") continue
    const named = namedIn(entry.turn)
    if (Option.isSome(named)) return named
  }
  return Option.none()
}
