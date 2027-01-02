import type { RecipeId, ToolCard } from "@refood/domain"
import { Option } from "effect"
import { parseProposal } from "./proposal.ts"
import type { AgentTurn, Conversation } from "./model/turn.ts"

/** The saved Recipe a card shows, for a card that shows one in full. */
const shownBy = (card: ToolCard): Option.Option<RecipeId> => {
  if (card._tag === "Recipe") return Option.some(card.recipeId)
  return card._tag === "Suggestion" ? card.savedAs : Option.none()
}

const namedIn = (turn: AgentTurn): Option.Option<RecipeId> => {
  for (const proposal of [...turn.proposals].reverse()) {
    const change = Option.getOrUndefined(parseProposal(proposal.action))
    if (change?.tool === "delete_recipe") return Option.some(change.input.id)
    if (change?.tool === "set_meal_slot" && change.input.recipeId !== null) return Option.some(change.input.recipeId)
  }
  for (const { card } of [...turn.cards].reverse()) {
    const shown = shownBy(card)
    if (Option.isSome(shown)) return shown
  }
  return Option.none()
}

/** The Recipe the talk is about: the latest one a reply showed or proposed to change. */
const recipeInTalk = (turns: readonly AgentTurn[]): Option.Option<RecipeId> => {
  for (const turn of [...turns].reverse()) {
    const named = namedIn(turn)
    if (Option.isSome(named)) return named
  }
  return Option.none()
}

/**
 * The Recipe to show beside the conversation: the one the talk is about, unless a card in the thread
 * already shows it, which the panel would only repeat.
 */
export const recipeBesideTalk = (conversation: Conversation): Option.Option<RecipeId> => {
  const turns = conversation.flatMap((entry) => (entry._tag === "Agent" ? [entry.turn] : []))
  return Option.filter(
    recipeInTalk(turns),
    (id) => !turns.some((turn) => turn.cards.some(({ card }) => Option.contains(shownBy(card), id)))
  )
}
