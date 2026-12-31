import {
  type AgentEvent,
  ChatCard,
  ChatCardId,
  type RecipeContent,
  type RecipeId,
  type RecipeImage,
  stepSentence,
  type ToolCard
} from "@refood/domain"
import { Option } from "effect"
import { randomUUID } from "node:crypto"

// The cards of one turn. A card shown again under its id replaces the one before it.

/** What a card is about, when showing it again should replace it rather than add another. */
export const cardSubject = (card: ToolCard): Option.Option<string> => {
  switch (card._tag) {
    case "Recipe":
      return Option.some(`Recipe ${card.recipeId}`)
    case "WeeklyPlan":
      return Option.some(`WeeklyPlan ${card.weekStart}`)
    case "ShoppingList":
      return Option.some(`ShoppingList ${card.listId}`)
    case "KitchenNote":
      return Option.some(`KitchenNote ${card.noteId}`)
    case "ImportJob":
      return Option.some(`ImportJob ${card.jobId}`)
    case "Suggestion":
    case "RecipeList":
    case "Products":
    case "CartChange":
      return Option.none()
  }
}

export const makeTurnCards = () => {
  const cards = new Map<ChatCardId, ChatCard>()
  const subjects = new Map<string, ChatCardId>()
  return {
    /**
     * The card under its id: the one of the same subject when there is one, else `placeholder`, the
     * id a client already holds a place under.
     */
    put: (card: ToolCard, placeholder: Option.Option<ChatCardId> = Option.none()): ChatCard => {
      const subject = cardSubject(card)
      const id = Option.getOrElse(
        Option.flatMap(subject, (key) => Option.fromNullishOr(subjects.get(key))),
        () => Option.getOrElse(placeholder, () => ChatCardId.make(randomUUID()))
      )
      if (Option.isSome(subject)) {
        subjects.set(subject.value, id)
      }
      const placed = ChatCard.make({ id, card })
      cards.set(id, placed)
      return placed
    },
    /** Adds the photo found for a suggestion. None when the card is no suggestion. */
    photograph: (id: ChatCardId, photo: RecipeImage): Option.Option<ChatCard> => {
      const card = cards.get(id)?.card
      if (card?._tag !== "Suggestion") {
        return Option.none()
      }
      const placed = ChatCard.make({ id, card: { ...card, photo: Option.some(photo) } })
      cards.set(id, placed)
      return Option.some(placed)
    },
    all: (): readonly ChatCard[] => [...cards.values()]
  }
}

export type TurnCards = ReturnType<typeof makeTurnCards>

export const cardEvent = ({ id, card }: ChatCard): Extract<AgentEvent, { readonly _tag: "Card" }> => ({
  _tag: "Card",
  id,
  card
})

/**
 * A suggestion the chef showed earlier, as short as the model needs to talk about it again. The
 * cards themselves are never sent to the model.
 */
export const suggestionDigest = (
  cardId: ChatCardId,
  content: RecipeContent,
  savedAs: Option.Option<RecipeId>
): string =>
  JSON.stringify({
    cardId,
    ...Option.match(savedAs, { onNone: () => ({}), onSome: (recipeId) => ({ savedAsRecipeId: recipeId }) }),
    title: content.title,
    servings: content.servings,
    totalMinutes: content.totalMinutes,
    ingredients: content.ingredients.map((ingredient) => ({
      name: ingredient.name,
      ...Option.match(ingredient.amount, {
        onNone: () => ({}),
        onSome: ({ quantity, unit }) => ({ quantity, unit })
      })
    })),
    steps: content.steps.map((step) => step.title ?? stepSentence(step, content.locale))
  })
