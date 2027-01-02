import { Option, Schema } from "effect"
import { CartChange, SilpoProductId } from "./Cart.ts"
import { CartPreview } from "./CartProposal.ts"
import {
  AgentCheckpointId,
  ChatCardId,
  ImportJobId,
  KitchenNoteId,
  MealPrepId,
  RecipeId,
  RecipeRevisionId,
  ShoppingListId
} from "./Ids.ts"
import { PrepPlace } from "./MealPrep.ts"
import { PantryAmount, type PantryItem, type PantryItemChange, PantryName, PantryPlace, PantryStock } from "./Pantry.ts"
import { PantryPhotoProposal } from "./PantryPhoto.ts"
import { RecipeImage } from "./Photo.ts"
import { type Amount, PositiveQuantity } from "./Quantity.ts"
import { ProductCandidate } from "./PlanningApi.ts"
import { RecipeContent, Servings, ShortText } from "./Recipe.ts"
import { IsoDate, MondayDate } from "./Dates.ts"
import { Meal, MealSlot } from "./Records.ts"
import { ShoppingListItem } from "./Shopping.ts"
import { WeekDraft, WeekDraftApplied } from "./WeekDraft.ts"
import type { Locale } from "./Locale.ts"
import { outageText, ServiceCause } from "./Outage.ts"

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

/** A PantryItem as a card keeps and shows it. */
export const PantryLine = Schema.Struct({ name: PantryName, place: PantryPlace, stock: PantryStock })
export type PantryLine = typeof PantryLine.Type

/** What happened to one item, for its line on a card. `shortBy` is how much more was used than there was. */
export const PantryLineChange = Schema.TaggedUnion({
  Added: { after: PantryLine },
  Changed: { before: PantryLine, after: PantryLine },
  Removed: { before: PantryLine, shortBy: Schema.OptionFromNullOr(PantryAmount) }
})
export type PantryLineChange = typeof PantryLineChange.Type

const pantryLine = ({ name, place, stock }: PantryItem): PantryLine => ({ name, place, stock })

export const pantryLineChange = (change: PantryItemChange): PantryLineChange => {
  switch (change._tag) {
    case "Added":
      return PantryLineChange.cases.Added.make({ after: pantryLine(change.after) })
    case "Changed":
      return PantryLineChange.cases.Changed.make({
        before: pantryLine(change.before),
        after: pantryLine(change.after)
      })
    case "Removed":
      return PantryLineChange.cases.Removed.make({ before: pantryLine(change.before), shortBy: change.shortBy })
  }
}

/** What a card calls a change: food put in, food taken out, an item set right, or one gone. */
export type PantryChangeKind = "added" | "used" | "set" | "removed"

export const pantryChangeKind = (change: PantryLineChange): PantryChangeKind => {
  switch (change._tag) {
    case "Added":
      return "added"
    case "Removed":
      return "removed"
    case "Changed": {
      const { before, after } = change
      if (before.name !== after.name || before.place !== after.place) return "set"
      if (before.stock._tag === "Measured" && after.stock._tag === "Measured") {
        if (before.stock.amount.unit !== after.stock.amount.unit) return "set"
        return after.stock.amount.quantity > before.stock.amount.quantity ? "added" : "used"
      }
      return after.stock._tag === "Staple" && after.stock.level === "out" ? "used" : "set"
    }
  }
}

/**
 * A Pantry amount as people read it: from a thousand grams or millilitres on, in kilograms or litres.
 * Takes a plain number, since an amount being stepped down may have reached zero.
 */
export const pantryScaled = ({
  quantity,
  unit
}: {
  readonly quantity: number
  readonly unit: PantryAmount["unit"]
}) => {
  if (unit === "piece" || quantity < 1000) return { quantity, unit }
  return { quantity: quantity / 1000, unit: unit === "g" ? ("kg" as const) : ("l" as const) }
}

/** A kept amount as a card writes it. */
export const pantryDisplayAmount = (amount: PantryAmount): Amount => {
  const { quantity, unit } = pantryScaled(amount)
  return { quantity: PositiveQuantity.make(quantity), unit }
}

/** What a `Pantry` card shows: what a call changed, or what there is. */
export const PantryShown = Schema.TaggedUnion({
  Changes: { changes: Schema.Array(PantryLineChange) },
  Contents: { items: Schema.Array(PantryLine) }
})
export type PantryShown = typeof PantryShown.Type

/** What a tap on a photo's card wrote, when, and the checkpoint whose Undo takes it back. */
export const PantryPhotoApplied = Schema.Struct({
  at: Schema.DateTimeUtcFromString,
  checkpointId: AgentCheckpointId,
  changes: Schema.Array(PantryLineChange)
})
export type PantryPhotoApplied = typeof PantryPhotoApplied.Type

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

/**
 * Something a tool did or found that the chat lays out as a card. Each carries what it shows, so a
 * client needs no other call to draw it.
 *
 * - `Suggestion` is a Recipe the chef proposes, saved nowhere until a Member saves it by its card's
 *   id. `savedAs` is set by refood when it reads the thread, never by the model, and is none again
 *   once that save is undone. `replaces` names the earlier suggestions of the same thread that this
 *   one takes the place of, as refood checked them; absent when it replaces none, and on older cards.
 * - `Recipe` is a saved one.
 */
export const ToolCard = Schema.TaggedUnion({
  Suggestion: {
    content: RecipeContent,
    photo: Schema.OptionFromNullOr(RecipeImage),
    savedAs: Schema.OptionFromNullOr(RecipeId),
    replaces: Schema.optionalKey(Schema.Array(ChatCardId))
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
  /** Cooking ahead as it stands: what gets made, for which days, where it goes and how long it takes. */
  MealPrep: {
    mealPrepId: MealPrepId,
    title: Schema.String,
    cookOn: IsoDate,
    dishes: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        finished: Schema.Boolean,
        /** The days of its meals, each once; empty for a dish that is for no planned meal. */
        days: Schema.Array(IsoDate),
        places: Schema.Array(PrepPlace)
      })
    ),
    /** The cook's own work, and all of it with the waiting. */
    handsOnMinutes: Schema.Finite,
    totalMinutes: Schema.Finite,
    archived: Schema.Boolean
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
  /**
   * A change that waits for the Member's tap, kept with the message so that it survives a reload and
   * shows on every device. Nothing draws it: the chat offers its button.
   */
  Proposal: {
    action: ProposedAction,
    state: Schema.Literals(["waiting", "applied"]),
    /** What a cart change showed of its products. Absent on other changes, and on older ones. */
    cart: Schema.optionalKey(CartPreview)
  },
  /** The names of the cart's products, for a confirm button to use. Nothing draws it. */
  CartNames: { products: Schema.Array(Schema.Struct({ productId: SilpoProductId, title: Schema.String })) },
  KitchenNote: { noteId: KitchenNoteId, text: Schema.String },
  Pantry: { shows: PantryShown },
  /**
   * What the chef read off a message's photos, for the Member to correct and apply. How it stands to
   * the Pantry is worked out where it is drawn, from the Pantry as it is then. It writes nothing until
   * tapped; `applied` is set by refood then, never by the model.
   */
  PantryPhoto: { proposal: PantryPhotoProposal, applied: Schema.OptionFromNullOr(PantryPhotoApplied) },
  ImportJob: { jobId: ImportJobId },
  /**
   * A week the chef put together, which saves nothing until tapped. A later draft of the chat stands
   * in front of it. `applied` is set by refood when the Member takes it over, never by the model.
   */
  WeekDraft: { draft: WeekDraft, applied: Schema.OptionFromNullOr(WeekDraftApplied) }
})
export type ToolCard = typeof ToolCard.Type

/** A card in a thread, under the id it is replaced under and a suggestion is saved by. */
export const ChatCard = Schema.Struct({ id: ChatCardId, card: ToolCard })
export type ChatCard = typeof ChatCard.Type

/** The suggestions among `cards` that a later suggestion replaced. */
export const replacedSuggestions = (cards: Iterable<ChatCard>): ReadonlySet<ChatCardId> =>
  new Set([...cards].flatMap(({ card }) => (card._tag === "Suggestion" ? (card.replaces ?? []) : [])))

/** Silpo's names of the products that cards have shown or named. */
export const productTitles = (cards: readonly ChatCard[]): ReadonlyMap<SilpoProductId, string> =>
  new Map(
    cards.flatMap(({ card }) => {
      if (card._tag === "Products" || card._tag === "CartNames")
        return card.products.map(({ productId, title }) => [productId, title] as const)
      if (card._tag !== "CartChange") return []
      return card.diff.flatMap(({ productId, title }) => (title === undefined ? [] : [[productId, title] as const]))
    })
  )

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
      readonly card: Exclude<ToolCard, { readonly _tag: "Products" | "CartNames" | "Proposal" }>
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
    if (card._tag === "CartNames" || card._tag === "Proposal") return []
    if (card._tag !== "Products") return [{ _tag: "Card", id, card }]
    return id === first && !changedCart ? [{ _tag: "Searches", id, searches }] : []
  })
}

/** The model provider did not serve a call: each names one `ServiceCause`. */
export const ModelFailure = Schema.Literals(["modelSilent", "modelBroken", "modelBusy", "modelRefused"])
export type ModelFailure = typeof ModelFailure.Type

export const modelCauses: Readonly<Record<ModelFailure, ServiceCause>> = {
  modelSilent: ServiceCause.cases.Silent.make({}),
  modelBroken: ServiceCause.cases.Broken.make({}),
  modelBusy: ServiceCause.cases.Busy.make({}),
  modelRefused: ServiceCause.cases.Refused.make({})
}

/** Why a model call failed, by the tag of the provider library's reason. */
export type ModelErrorReason =
  | { readonly _tag: "NetworkError"; readonly reason: string }
  | {
      readonly _tag:
        | "RateLimitError"
        | "InternalProviderError"
        | "UnknownError"
        | "InvalidResponseError"
        | "InvalidOutputError"
        | "StructuredOutputError"
        | "QuotaExhaustedError"
        | "ContentPolicyError"
        | "ToolNotFoundError"
        | "ToolParameterValidationError"
        | "AuthenticationError"
        | "InvalidRequestError"
        | "InvalidUserInputError"
        | "RequestRejectedError"
        | "UnsupportedSchemaError"
        | "InvalidToolResultError"
        | "ToolResultEncodingError"
        | "ToolConfigurationError"
        | "ToolkitRequiredError"
    }

/** The one place the model provider's errors become what a Member is told. */
export const modelOutcomeOf = (reason: ModelErrorReason): ModelFailure | "quotaExhausted" | "replyIncomplete" => {
  switch (reason._tag) {
    case "NetworkError":
      return reason.reason === "TransportError" ? "modelSilent" : "modelRefused"
    case "RateLimitError":
      return "modelBusy"
    // An answer that cannot be read passes too: the turn asks again by itself.
    case "InternalProviderError":
    case "UnknownError":
    case "InvalidResponseError":
    case "InvalidOutputError":
    case "StructuredOutputError":
      return "modelBroken"
    case "QuotaExhaustedError":
      return "quotaExhausted"
    // No answer worth having: refused by the provider's rules, or the model's own slip.
    case "ContentPolicyError":
    case "ToolNotFoundError":
    case "ToolParameterValidationError":
      return "replyIncomplete"
    case "AuthenticationError":
    case "InvalidRequestError":
    case "InvalidUserInputError":
    case "RequestRejectedError":
    case "UnsupportedSchemaError":
    case "InvalidToolResultError":
    case "ToolResultEncodingError":
    case "ToolConfigurationError":
    case "ToolkitRequiredError":
      return "modelRefused"
  }
}

/** What a Member reads for each, the same in every client. */
export const modelFailureTexts = (locale: Locale): Readonly<Record<ModelFailure, string>> => ({
  modelSilent: outageText("model", modelCauses.modelSilent, locale),
  modelBroken: outageText("model", modelCauses.modelBroken, locale),
  modelBusy: outageText("model", modelCauses.modelBusy, locale),
  modelRefused: outageText("model", modelCauses.modelRefused, locale)
})

/** refood's own allowance with the model provider is used up. */
export const aiLimitText = (locale: Locale): string => {
  switch (locale) {
    case "en":
      return "refood has used up its AI allowance for now. That's on refood's side, not yours. Try again later."
    case "uk":
      return "refood вичерпав свій ліміт запитів до ШІ. Ви тут ні до чого. Спробуйте пізніше."
  }
}

/**
 * Why a chat turn or an Ask Chef question was not started: too many of the Member's own are still
 * running, or they asked too many lately. The model allowance is shared, so each Member has a part.
 */
export const TurnRefusal = Schema.Literals(["turnsRunning", "turnsLimited"])
export type TurnRefusal = typeof TurnRefusal.Type

/** What a Member is told when their turn or question was not started. */
export const turnRefusalTexts = (locale: Locale): Readonly<Record<TurnRefusal, string>> => {
  switch (locale) {
    case "en":
      return {
        turnsRunning: "The chef is still answering you elsewhere. Send this again once that answer is done.",
        turnsLimited: "You have asked the chef a lot in the last hour. Try again in a few minutes."
      }
    case "uk":
      return {
        turnsRunning: "Шеф ще відповідає вам в іншому місці. Надішліть це ще раз, коли він договорить.",
        turnsLimited: "За останню годину ви поставили шефу дуже багато запитань. Спробуйте знову за кілька хвилин."
      }
  }
}

/** Why a turn ended without finishing. A client shows each one as a fixed message. */
export const AgentFailure = Schema.Literals([
  "threadNotFound",
  ...ModelFailure.literals,
  "quotaExhausted",
  ...TurnRefusal.literals,
  // The model's answer was cut off, blocked or empty. Whatever text arrived before stays.
  "replyIncomplete",
  "storageUnavailable",
  "timedOut",
  "actionFailed",
  // A photo the message names is not there to send: gone, sent before or not the sender's.
  "photoGone",
  // The chat's last message is still being answered.
  "threadBusy",
  // This very message was sent before, and its answer is over: it is in the stored messages.
  "messageRepeated"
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
 * One element of a turn's output. `Done`, `Failed` and `Stopped` are terminal, and every turn ends
 * with exactly one of them. `Checkpoint` names the turn's AgentCheckpoint, for Undo; it comes before the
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
  /** How far a cart is filled: `done` of the `total` products looked for this turn are in it. */
  Progress: { done: Schema.Int, total: Schema.Int },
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
  /** `cardId` is the card that keeps the proposal, which a tap names so that it is applied once. */
  Proposal: { action: ProposedAction, cardId: Schema.optionalKey(ChatCardId), cart: Schema.optionalKey(CartPreview) },
  Checkpoint: { checkpointId: AgentCheckpointId },
  Done: {},
  Failed: { reason: AgentFailure },
  /** The Member stopped it. What was said so far is kept. */
  Stopped: {}
})
export type AgentEvent = typeof AgentEvent.Type

/** A proposal of a thread that a Member can still tap: which message it is under, and its card. */
export interface WaitingProposal {
  readonly message: number
  readonly cardId: ChatCardId
  readonly action: ProposedAction
  readonly cart?: CartPreview
}

const isCartProposal = (card: ToolCard): boolean => card._tag === "Proposal" && card.action.tool === "silpo_sync_cart"

/**
 * The proposals still to offer, of a thread's messages in order. An applied one is gone, and so is a
 * cart change that a later message's cart change or cart proposal has overtaken, which no longer
 * fits the cart.
 */
export const waitingProposals = (
  messages: readonly { readonly cards: readonly ChatCard[] }[]
): readonly WaitingProposal[] => {
  const lastCart = messages.reduce(
    (last, { cards }, index) =>
      cards.some(({ card }) => card._tag === "CartChange" || isCartProposal(card)) ? index : last,
    -1
  )
  return messages.flatMap(({ cards }, message) =>
    cards.flatMap(({ card, id }) =>
      card._tag !== "Proposal" || card.state !== "waiting" || (isCartProposal(card) && message < lastCart)
        ? []
        : [{ message, cardId: id, action: card.action, ...(card.cart === undefined ? {} : { cart: card.cart }) }]
    )
  )
}
