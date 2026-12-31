import { Option, Schema } from "effect"
import { CartChange } from "./Cart.ts"
import {
  AgentCheckpointId,
  ChatCardId,
  ImportJobId,
  KitchenNoteId,
  RecipeId,
  RecipeRevisionId,
  ShoppingListId
} from "./Ids.ts"
import { RecipeImage } from "./Photo.ts"
import { ProductCandidate } from "./PlanningApi.ts"
import { RecipeContent, Servings, ShortText } from "./Recipe.ts"
import { Meal, MealSlot, MondayDate, IsoDate } from "./Records.ts"
import { ShoppingListItem } from "./Shopping.ts"

// What one agent turn tells the client, shared by the agent, apps/api (over SSE), apps/bot and
// apps/web.

/** A saved Recipe as a list shows it. */
export const RecipeSummary = Schema.Struct({
  recipeId: RecipeId,
  title: Schema.String,
  description: Schema.optionalKey(Schema.String),
  totalMinutes: Schema.optionalKey(Schema.Int),
  servings: Servings,
  photo: Schema.OptionFromNullOr(RecipeImage)
})
export type RecipeSummary = typeof RecipeSummary.Type

/**
 * Something a tool did or found that the chat lays out as a card. Each carries what it shows, so a
 * client needs no other call to draw it.
 *
 * - `Suggestion` is a Recipe the chef proposes, saved nowhere until a Member saves it by its card's
 *   id. `savedAs` is set by refood when it reads the thread, never by the model, and is none again
 *   once that save is undone.
 * - `Recipe` is a saved one.
 */
export const ToolCard = Schema.TaggedUnion({
  Suggestion: {
    content: RecipeContent,
    photo: Schema.OptionFromNullOr(RecipeImage),
    savedAs: Schema.OptionFromNullOr(RecipeId)
  },
  Recipe: {
    recipeId: RecipeId,
    revisionId: RecipeRevisionId,
    content: RecipeContent,
    photo: Schema.OptionFromNullOr(RecipeImage)
  },
  RecipeList: { recipes: Schema.Array(RecipeSummary) },
  WeeklyPlan: {
    weekStart: MondayDate,
    slots: Schema.Array(
      Schema.Struct({
        day: MealSlot.fields.day,
        meal: Meal,
        servings: Servings,
        /** None for an empty slot, or one whose Recipe was deleted. */
        recipe: Schema.OptionFromNullOr(Schema.Struct({ recipeId: RecipeId, title: Schema.String }))
      })
    )
  },
  ShoppingList: { listId: ShoppingListId, items: Schema.Array(ShoppingListItem) },
  Products: {
    products: Schema.Array(ProductCandidate),
    /** What was searched for. */
    query: Schema.optionalKey(Schema.String)
  },
  CartChange: {
    /** `title` is Silpo's name of the product, when refood has seen it. */
    diff: Schema.Array(
      Schema.Struct({
        ...CartChange.fields,
        title: Schema.optionalKey(Schema.String),
        /** What the quantities count, when refood has seen the product. */
        unit: Schema.optionalKey(Schema.Literals(["kg", "pcs"]))
      })
    )
  },
  KitchenNote: { noteId: KitchenNoteId, text: Schema.String },
  ImportJob: { jobId: ImportJobId }
})
export type ToolCard = typeof ToolCard.Type

/** A card in a thread, under the id it is replaced under and a suggestion is saved by. */
export const ChatCard = Schema.Struct({ id: ChatCardId, card: ToolCard })
export type ChatCard = typeof ChatCard.Type

/** One product search of a reply: what was asked for, when the card says, and what was offered. */
export interface ProductSearch {
  readonly query: Option.Option<string>
  readonly products: readonly ProductCandidate[]
}

/** A card as a client draws it: the searches of a reply stand together as one. */
export type DrawnCard =
  | {
      readonly _tag: "Card"
      readonly id: ChatCardId
      readonly card: Exclude<ToolCard, { readonly _tag: "Products" }>
    }
  | { readonly _tag: "Searches"; readonly id: ChatCardId; readonly searches: readonly ProductSearch[] }

/**
 * A reply's cards as they are drawn. Beside a cart change, what was searched for is left out, which
 * covers replies stored before the runtime did so. The other searches make one card, where the first
 * one stood; a query asked again keeps only its latest answer.
 */
export const drawnCards = (cards: readonly ChatCard[]): readonly DrawnCard[] => {
  const changedCart = cards.some(({ card }) => card._tag === "CartChange")
  const searches = cards.reduce<readonly ProductSearch[]>((found, { card }) => {
    if (card._tag !== "Products") return found
    const query = Option.fromUndefinedOr(card.query)
    const kept = Option.isNone(query) ? found : found.filter((search) => !Option.contains(search.query, query.value))
    return [...kept, { query, products: card.products }]
  }, [])
  const first = cards.find(({ card }) => card._tag === "Products")?.id
  return cards.flatMap(({ card, id }): readonly DrawnCard[] => {
    if (card._tag !== "Products") return [{ _tag: "Card", id, card }]
    return id === first && !changedCart ? [{ _tag: "Searches", id, searches }] : []
  })
}

/**
 * A change the agent wanted to make in a marked turn (docs/ARCHITECTURE.md, "Untrusted content in
 * turns"). It has not happened. The Member applies it with a button, which runs it as a new call
 * outside the marked turn, with its own AgentCheckpoint.
 */
export const ProposedAction = Schema.Struct({
  tool: Schema.NonEmptyString,
  input: Schema.Json
})
export type ProposedAction = typeof ProposedAction.Type

/** Why a turn ended without finishing. A client shows each one as a fixed message. */
export const AgentFailure = Schema.Literals([
  "threadNotFound",
  "modelUnavailable",
  "quotaExhausted",
  // The model's answer was cut off, blocked or empty. Whatever text arrived before stays.
  "replyIncomplete",
  "storageUnavailable",
  "stepLimit",
  "tokenLimit",
  "timedOut",
  "actionFailed"
])
export type AgentFailure = typeof AgentFailure.Type

/** One dish a change added, changed or removed, with its day when it is on the plan. */
export const DishChange = Schema.Struct({
  kind: Schema.Literals(["added", "changed", "removed"]),
  dish: Schema.String,
  date: Schema.OptionFromNullOr(IsoDate)
})
export type DishChange = typeof DishChange.Type

/**
 * One element of a turn's output. `Done` and `Failed` are terminal, and every stream ends with
 * exactly one of them. `Checkpoint` names the turn's AgentCheckpoint, for Undo; it comes before the
 * terminal element of a turn that changed something, also when that turn failed.
 */
export const AgentEvent = Schema.TaggedUnion({
  TextDelta: { text: Schema.String },
  ToolStarted: { callId: Schema.String, tool: Schema.String },
  ToolFinished: {
    callId: Schema.String,
    tool: Schema.String,
    outcome: Schema.Literals(["succeeded", "failed", "refused"]),
    /** The dishes the call changed, for the list beside Undo. */
    changes: Schema.optionalKey(Schema.Array(DishChange))
  },
  // A Recipe is being written: a client holds the place of its card until the card with this id, or the
  // end of the turn. Sent again under the id when the Recipe is written again. It is not stored.
  Writing: { id: ChatCardId, title: ShortText },
  // A card under an id already shown replaces it, as when its photo arrives after it.
  Card: { ...ChatCard.fields },
  /**
   * A suggestion's card was saved as this Recipe. The card may be in an earlier reply, so it is
   * marked where it stands instead of being sent again.
   */
  SuggestionSaved: { cardId: ChatCardId, recipeId: RecipeId },
  Proposal: { action: ProposedAction },
  Checkpoint: { checkpointId: AgentCheckpointId },
  Done: {},
  Failed: { reason: AgentFailure }
})
export type AgentEvent = typeof AgentEvent.Type
