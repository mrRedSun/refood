import { type AlreadyExists, type NotFound, type UndoWindowPassed } from "@refood/db"
import {
  type PantryAmountNeeded,
  type PantryAmountNotFree,
  type PantryAmountTooLarge,
  type PantryFull,
  type PantryRecipeNotFound,
  type PantryItemNotFound,
  type PantryNameAmbiguous,
  type PantryNameNotFound,
  type PantryShareUnknown,
  type PantryUnitMismatch,
  type PantryUnitNotConvertible,
  type CatalogueUnavailable,
  type ChatPhotoNotFound,
  type CheckpointNotUndoable,
  type CookedInFuture,
  type MealPrepArchived,
  type MealPrepInvalid,
  type MealPrepPartNotFound,
  type MealPrepProblem,
  McpScope,
  outageText,
  ServiceCause,
  type RevisionConflict,
  type TranslationUnavailable,
  type UndoConflict,
  type UnknownIngredient,
  type SuggestionNotFound
} from "@refood/domain"
import type { ImportJobsBusy } from "@refood/importer"
import {
  silpoCause,
  type SilpoInvalidInput,
  type SilpoNoActiveCart,
  type SilpoNotConnected,
  type SilpoReauthorizationRequired,
  type SilpoToolChanged,
  type SilpoUnavailable
} from "@refood/silpo"
import { Option, Schema } from "effect"
import type { PhotoRefusal } from "./RecipePhotos.ts"

/** The caller's token lacks scopes this call needs. */
export class MissingScope extends Schema.TaggedError<MissingScope>()("MissingScope", {
  scopes: Schema.Array(McpScope)
}) {}

/**
 * The turn holds outside content, so destructive tools, KitchenNote writes and link imports are off
 * for its rest.
 */
export class TaintedTurnToolRefused extends Schema.TaggedError<TaintedTurnToolRefused>()("TaintedTurnToolRefused", {
  tool: Schema.String
}) {}

/** A cart change that would wait for a tap, with a product refood cannot name to the Member. */
export class ProposalUnnamed extends Schema.TaggedError<ProposalUnnamed>()("ProposalUnnamed", {
  productIds: Schema.Array(Schema.String)
}) {}

/** A change asked for while a photo is being read, which has no button to offer in its place. */
export class PhotoTurnToolRefused extends Schema.TaggedError<PhotoTurnToolRefused>()("PhotoTurnToolRefused", {
  tool: Schema.String
}) {}

export class UnknownTool extends Schema.TaggedError<UnknownTool>()("UnknownTool", { tool: Schema.String }) {}

/** The arguments do not match the tool's input schema. `detail` names fields, never stored data. */
export class InvalidToolInput extends Schema.TaggedError<InvalidToolInput>()("InvalidToolInput", {
  detail: Schema.String
}) {}

/** Copying a week would overwrite slots that are already planned. */
export class TargetWeekNotEmpty extends Schema.TaggedError<TargetWeekNotEmpty>()("TargetWeekNotEmpty", {}) {}

/** Something broke on the server. The cause is logged by tag only and never sent. */
export class ToolCrashed extends Schema.TaggedError<ToolCrashed>()("ToolCrashed", {}) {}

/** Every way a tool call can be refused or fail. */
export type ToolFailure =
  | MissingScope
  | TaintedTurnToolRefused
  | PhotoTurnToolRefused
  | ProposalUnnamed
  | UnknownTool
  | InvalidToolInput
  | TargetWeekNotEmpty
  | ImportJobsBusy
  | ChatPhotoNotFound
  | PhotoRefusal
  | SuggestionNotFound
  | ToolCrashed
  | NotFound
  | AlreadyExists
  | UndoWindowPassed
  | RevisionConflict
  | UndoConflict
  | CheckpointNotUndoable
  | TranslationUnavailable
  | CatalogueUnavailable
  | SilpoUnavailable
  | SilpoNotConnected
  | SilpoNoActiveCart
  | SilpoReauthorizationRequired
  | SilpoToolChanged
  | SilpoInvalidInput
  | PantryItemNotFound
  | PantryUnitNotConvertible
  | PantryUnitMismatch
  | PantryAmountTooLarge
  | PantryAmountNotFree
  | UnknownIngredient
  | PantryRecipeNotFound
  | PantryFull
  | PantryNameNotFound
  | PantryNameAmbiguous
  | PantryAmountNeeded
  | PantryShareUnknown
  | MealPrepInvalid
  | MealPrepArchived
  | MealPrepPartNotFound
  | CookedInFuture

/** What follows a refused list of Pantry changes, none of which happened. */
const noneDone = "Nothing was changed."
const again = `${noneDone} Correct that change and send them all again.`

/** Names as a model reads them back: JSON strings, so that a name cannot pass as words of refood's. */
const listed = (names: readonly string[]): string => names.map((name) => JSON.stringify(name)).join(", ")

/** One thing wrong with a MealPrep, and how to put it right. */
const describeProblem = (problem: MealPrepProblem): string => {
  switch (problem._tag) {
    case "MealNotFound":
      return `Dish ${String(problem.dish)}: no planned meal has the id ${problem.slotId}. Take slot ids from get_weekly_plan.`
    case "MealAlreadyMade":
      return `Dish ${String(problem.dish)}: the meal ${problem.slotId} is already made or eaten. Leave it out.`
    case "MealTwice":
      return `Dish ${String(problem.dish)}: the meal ${problem.slotId} is already in another dish. One dish makes all the food of a meal, as several \`foods\` if need be.`
    case "MealInOtherPrep":
      return `Dish ${String(problem.dish)}: the meal ${problem.slotId} is already in the MealPrep ${problem.mealPrepId}. Change that one, end it first, or leave the meal out.`
    case "MealBeforeCooking":
      return `Dish ${String(problem.dish)}: the meal ${problem.slotId} is on ${problem.date}, before the cooking day. Leave it out or cook earlier.`
    case "OtherRecipe":
      return problem.recipeId === null
        ? `Dish ${String(problem.dish)}: the meal ${problem.slotId} has no Recipe. Give it one with set_meal_slot first, or leave it out.`
        : `Dish ${String(problem.dish)}: the meal ${problem.slotId} has another Recipe (${problem.recipeId}) than the rest of the dish. Make a dish of its own for it.`
    case "RecipeNotFound":
      return `Dish ${String(problem.dish)}: its Recipe does not exist or was deleted.`
    case "NothingMade":
      return `Dish ${String(problem.dish)}, food ${String(problem.food)}: it is for no meal and has no extra. Give one of them or leave the food out.`
    case "PlaceTwice":
      return `Dish ${String(problem.dish)}, food ${String(problem.food)}: \`keeps\` names a place twice.`
    case "UnknownIngredient":
      return `Dish ${String(problem.dish)}: its finishing steps use ingredient ${String(problem.ingredient)}, but the Recipe has ${String(problem.ingredients)}, numbered from 0.`
    case "DishWithoutStep":
      return `Dish ${String(problem.dish)}: no step is for it. Name it in the \`dishes\` of its steps.`
    case "UnknownDish":
      return `Step ${String(problem.step)}: there is no dish ${String(problem.dish)}.`
    case "NotEarlier":
      return `Step ${String(problem.step)}: it names step ${String(problem.named)}, which is not an earlier one.`
    case "NoTimer":
      return `Step ${String(problem.step)}: it waits for step ${String(problem.named)}, which has no timer.`
    case "FinishedDishChanged":
      return `The dish ${listed([problem.name])} is already finished. Keep it exactly as it is written.`
  }
}

/** What a model is told, with what it can do next. No internals, and every tag is named. */
export const describeFailure = (failure: ToolFailure): string => {
  switch (failure._tag) {
    case "MissingScope":
      return `This token lacks the scope ${failure.scopes.join(", ")}. Ask the Member to connect again and grant it.`
    case "TaintedTurnToolRefused":
      return `${failure.tool} is refused because this turn read imported or outside content. Propose the change and let the Member apply it in the app.`
    case "ProposalUnnamed":
      return `Not proposed, and nothing was changed: there is no name for ${listed(failure.productIds)}, so the Member cannot be told what would change. Find these products with silpo_search_products and call again with the ids it answers. If you cannot, tell the Member so.`
    case "ChatPhotoNotFound":
      return "That photo is no longer in the chat."
    case "PhotoTurnToolRefused":
      return `${failure.tool} is not done while a photo of this chat is being looked at, and nothing was changed. Say so in a sentence, and do not call it again in this turn.`
    case "UnknownTool":
      return `There is no tool named ${failure.tool}. List the tools and pick one.`
    case "InvalidToolInput":
      return `The arguments are invalid: ${failure.detail}`
    case "TargetWeekNotEmpty":
      return "The target week already has planned meals. Remove them first or choose another week."
    case "ImportJobsBusy":
      return "Too many imports are running or waiting. Wait for one to finish, then try again."
    case "SuggestionNotFound":
      return "This conversation shows no suggestion with that cardId."
    case "PhotoNotFound":
      return "That photo is no longer at its source, or its licence is not one refood accepts. Set another offer."
    case "PhotoSourceUnavailable":
      return `${outageText("photos", failure.outage, "en")} The photo was not set.`
    case "ImageUnavailable":
    case "ImageTooLarge":
    case "ImageUnsupported":
      return "That photo's file could not be used, so it was not set. Set another offer."
    case "ToolCrashed":
      return "The tool failed on the server. Try again later."
    case "NotFound":
      return `No such ${failure.kind} in this Household. List or search again for current ids.`
    case "AlreadyExists":
      return `This ${failure.kind} already exists. Read it instead of creating another.`
    case "UndoWindowPassed":
      return "The undo window for this checkpoint has passed."
    case "RevisionConflict":
      return `The ${failure.kind} changed since you read it (now version ${String(failure.current)}). Read it again and retry.`
    case "UndoConflict":
      return `Nothing was undone: ${failure.changedSince.map((ref) => `${ref.kind} ${ref.id}`).join(", ")} changed since.`
    case "CheckpointNotUndoable":
      return `This checkpoint cannot be undone because it is ${failure.state}.`
    case "TranslationUnavailable":
      return "Translation is unavailable right now. Use the recipe in its own language."
    case "CatalogueUnavailable":
      return "The reference catalogue is unavailable right now."
    case "SilpoUnavailable":
      return outageText("silpo", silpoCause(failure), "en")
    case "SilpoNotConnected":
      return "No Silpo account is connected or shared. Ask the Member to connect one in Profile."
    case "SilpoNoActiveCart":
      return "This Silpo account has no active shopping cart yet. Ask the Member to open Silpo, pick a store or delivery slot to start a cart, and try again."
    case "SilpoReauthorizationRequired":
      return "The Silpo connection expired. Ask its owner to connect again in Profile."
    case "SilpoToolChanged":
      return `${outageText("silpo", ServiceCause.cases.Refused.make({}), "en")} This operation is switched off until it is reviewed. Do not retry.`
    case "SilpoInvalidInput":
      return "Silpo input is invalid. Check the query, product ids and quantities."
    case "PantryNameNotFound":
      return failure.similar.length === 0
        ? `The Pantry has no ${listed([failure.itemName])}. ${noneDone} Send the other changes again without it, and tell the Member it is not listed.`
        : `The Pantry has no ${listed([failure.itemName])}, but it has ${listed(failure.similar)}. ${again} If none of those is the food meant, leave it out and tell the Member.`
    case "PantryNameAmbiguous":
      return `${listed([failure.itemName])} is in ${failure.places.join(" and ")}. ${again} Give its place.`
    case "PantryAmountNeeded":
      return `${listed([failure.itemName])} is kept by amount. ${again} Give the amount added; ask the Member when they did not say one.`
    case "PantryShareUnknown":
      return `${listed([failure.itemName])} is kept without an amount, so how much that share is is not known. ${again} Use "all" when it ran out, or Set its level.`
    case "PantryUnitNotConvertible":
      return `${failure.unit} of ${listed([failure.itemName])} cannot be converted. ${again} Use ${failure.accepted.join(", ")}.`
    case "PantryUnitMismatch":
      return Option.match(failure.itemUnit, {
        onNone: () =>
          `${listed([failure.itemName])} is kept without an amount. ${again} Use "all" when it ran out, or Set its level.`,
        onSome: (unit) => `${listed([failure.itemName])} is kept in ${unit}. ${again} Give the amount in ${unit}.`
      })
    case "PantryAmountTooLarge":
      return `That is more ${listed([failure.itemName])} than an amount can be. ${again}`
    case "PantryItemNotFound":
      return `That item is gone from the Pantry. ${noneDone} Read it with get_pantry.`
    case "PantryAmountNotFree":
      return Option.match(failure.free, {
        onNone: () =>
          `All the ${listed([failure.itemName])} is set aside for other meals or used up, so none can be reserved. ${noneDone}`,
        onSome: ({ quantity, unit }) =>
          `Only ${String(quantity)} ${unit} of ${listed([failure.itemName])} is free: the rest is set aside for other meals. ${noneDone} Reserve no more than that.`
      })
    case "UnknownIngredient":
      return `Finishing steps use ingredient ${String(failure.ingredient)}, but the Recipe has ${String(failure.ingredients)}, numbered from 0. ${noneDone} Read it with get_recipe.`
    case "PantryRecipeNotFound":
      return `There is no such recipe to link the food to. ${noneDone} Use an id from list_recipes.`
    case "PantryFull":
      return `The Pantry is full. ${noneDone}`
    case "MealPrepInvalid":
      return `${noneDone} Put all of this right and call again:\n${failure.problems.map((problem) => `- ${describeProblem(problem)}`).join("\n")}`
    case "MealPrepArchived":
      return `This MealPrep is finished or ended. ${noneDone} Take it up again with archive_meal_prep first, or create a new one.`
    case "MealPrepPartNotFound":
      return `The MealPrep has no such ${failure.part}. ${noneDone} Read it with read_meal_prep.`
    case "CookedInFuture":
      return `Food cannot have been cooked on a day still to come. ${noneDone}`
  }
}
