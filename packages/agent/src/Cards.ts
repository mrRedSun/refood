import {
  type AgentEvent,
  ChatCard,
  ChatCardId,
  mergeProposals,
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
    case "MealPrep":
      return Option.some(`MealPrep ${card.mealPrepId}`)
    case "ShoppingList":
      return Option.some(`ShoppingList ${card.listId}`)
    case "KitchenNote":
      return Option.some(`KitchenNote ${card.noteId}`)
    case "ImportJob":
      return Option.some(`ImportJob ${card.jobId}`)
    case "Pantry":
      // A later reading replaces the earlier one; each change keeps a card of its own.
      return card.shows._tag === "Contents" ? Option.some("Pantry") : Option.none()
    case "CartNames":
      return Option.some("CartNames")
    // The photos of one message make one card.
    case "PantryPhoto":
      return Option.some("PantryPhoto")
    // A turn puts up one week; a later call replaces it.
    case "WeekDraft":
      return Option.some("WeekDraft")
    case "Proposal":
    case "Suggestion":
    case "RecipeList":
    case "Products":
    case "CartChange":
      return Option.none()
  }
}

/**
 * What adds up over a turn: the cart's names, since a button may need any product that any of them
 * named, and what the photos of one message show.
 */
const joined = (before: ToolCard | undefined, next: ToolCard): ToolCard => {
  if (before?._tag === "PantryPhoto" && next._tag === "PantryPhoto") {
    return { ...next, proposal: mergeProposals(before.proposal, next.proposal) }
  }
  if (before?._tag !== "CartNames" || next._tag !== "CartNames") return next
  const products = new Map([...before.products, ...next.products].map((product) => [product.productId, product]))
  return { ...next, products: [...products.values()] }
}

/**
 * A turn's cards. What a read-only tool found is held back until the answer is complete, and dropped
 * when the turn changed or suggested something, so a card never appears and then vanishes.
 */
export const makeTurnCards = () => {
  /** The cards shown, and those still held back. */
  const cards = new Map<ChatCardId, ChatCard>()
  const held = new Map<ChatCardId, ChatCard>()
  const subjects = new Map<string, ChatCardId>()
  let acted = false

  /** The card under its id: the one of the same subject when there is one, else `placeholder`. */
  const placed = (card: ToolCard, placeholder: Option.Option<ChatCardId>): ChatCard => {
    const subject = cardSubject(card)
    const id = Option.getOrElse(
      Option.flatMap(subject, (key) => Option.fromNullishOr(subjects.get(key))),
      () => Option.getOrElse(placeholder, () => ChatCardId.make(randomUUID()))
    )
    if (Option.isSome(subject)) {
      subjects.set(subject.value, id)
    }
    return ChatCard.make({ id, card: joined(cards.get(id)?.card, card) })
  }
  /** Shows a card now. `placeholder` is an id a client already holds a place under. */
  const put = (card: ToolCard, placeholder: Option.Option<ChatCardId> = Option.none()): ChatCard => {
    const next = placed(card, placeholder)
    held.delete(next.id)
    cards.set(next.id, next)
    return next
  }

  return {
    put,
    /** Holds back what was only looked up. A card already on screen is brought up to date: returned. */
    lookedUp: (card: ToolCard): Option.Option<ChatCard> => {
      const next = placed(card, Option.none())
      // Nothing draws the cart's names, and a button may need them whatever the turn does next.
      if (cards.has(next.id) || card._tag === "CartNames") {
        return Option.some(put(card))
      }
      held.set(next.id, next)
      return Option.none()
    },
    /** The turn changed or suggested something, which is what its answer shows. */
    acted: () => {
      acted = true
    },
    /** The held cards to show now that the answer is complete: none when the turn acted. */
    release: (): readonly ChatCard[] => {
      const released = acted ? [] : [...held.values()]
      held.clear()
      for (const card of released) {
        cards.set(card.id, card)
      }
      return released
    },
    /** Whether the answer has or will have a card. */
    any: (): boolean =>
      [...cards.values()].some(({ card }) => card._tag !== "CartNames" && card._tag !== "Proposal") ||
      (!acted && held.size > 0),
    /** Adds the photo found for a suggestion. None when the card is no suggestion. */
    photograph: (id: ChatCardId, photo: RecipeImage): Option.Option<ChatCard> => {
      const card = cards.get(id)?.card
      if (card?._tag !== "Suggestion") {
        return Option.none()
      }
      const next = ChatCard.make({ id, card: { ...card, photo: Option.some(photo) } })
      cards.set(id, next)
      return Option.some(next)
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
/**
 * A suggestion a later one replaced, named only, so that the chef saves, plans or goes on with the
 * newer one instead.
 */
export const replacedDigest = (cardId: ChatCardId, content: RecipeContent, savedAs: Option.Option<RecipeId>): string =>
  JSON.stringify({
    cardId,
    ...Option.match(savedAs, { onNone: () => ({}), onSome: (recipeId) => ({ savedAsRecipeId: recipeId }) }),
    title: content.title,
    replaced: "by a newer suggestion: use that one"
  })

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
