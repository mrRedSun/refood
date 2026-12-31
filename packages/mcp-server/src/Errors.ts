import { type AlreadyExists, type NotFound, type UndoWindowPassed } from "@refood/db"
import {
  type CatalogueUnavailable,
  type CheckpointNotUndoable,
  McpScope,
  type RevisionConflict,
  type TranslationUnavailable,
  type UndoConflict
} from "@refood/domain"
import type { ImportJobsBusy } from "@refood/importer"
import type {
  SilpoInvalidInput,
  SilpoNotConnected,
  SilpoReauthorizationRequired,
  SilpoToolChanged,
  SilpoUnavailable
} from "@refood/silpo"
import { Schema } from "effect"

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

export class UnknownTool extends Schema.TaggedError<UnknownTool>()("UnknownTool", { tool: Schema.String }) {}

/** The arguments do not match the tool's input schema. `detail` names fields, never stored data. */
export class InvalidToolInput extends Schema.TaggedError<InvalidToolInput>()("InvalidToolInput", {
  detail: Schema.String
}) {}

/** Copying a week would overwrite slots that are already planned. */
export class TargetWeekNotEmpty extends Schema.TaggedError<TargetWeekNotEmpty>()("TargetWeekNotEmpty", {}) {}

/** A capability this deployment has not been given an implementation for. */
export class FeatureUnavailable extends Schema.TaggedError<FeatureUnavailable>()("FeatureUnavailable", {
  feature: Schema.Literals(["import", "silpo", "translation", "catalogue"])
}) {}

/** Something broke on the server. The cause is logged by tag only and never sent. */
export class ToolCrashed extends Schema.TaggedError<ToolCrashed>()("ToolCrashed", {}) {}

/** Every way a tool call can be refused or fail. */
export type ToolFailure =
  | MissingScope
  | TaintedTurnToolRefused
  | UnknownTool
  | InvalidToolInput
  | TargetWeekNotEmpty
  | FeatureUnavailable
  | ImportJobsBusy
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
  | SilpoReauthorizationRequired
  | SilpoToolChanged
  | SilpoInvalidInput

/** What a model is told, with what it can do next. No internals, and every tag is named. */
export const describeFailure = (failure: ToolFailure): string => {
  switch (failure._tag) {
    case "MissingScope":
      return `This token lacks the scope ${failure.scopes.join(", ")}. Ask the Member to connect again and grant it.`
    case "TaintedTurnToolRefused":
      return `${failure.tool} is refused because this turn read imported or outside content. Propose the change and let the Member apply it in the app.`
    case "UnknownTool":
      return `There is no tool named ${failure.tool}. List the tools and pick one.`
    case "InvalidToolInput":
      return `The arguments are invalid: ${failure.detail}`
    case "TargetWeekNotEmpty":
      return "The target week already has planned meals. Remove them first or choose another week."
    case "FeatureUnavailable":
      return `The ${failure.feature} feature is not set up on this server. Do not retry.`
    case "ImportJobsBusy":
      return "Too many imports are running or waiting. Wait for one to finish, then try again."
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
      return "Silpo is unavailable right now. Try again later."
    case "SilpoNotConnected":
      return "No Silpo account is connected or shared. Ask the Member to connect one in Profile."
    case "SilpoReauthorizationRequired":
      return "The Silpo connection expired. Ask its owner to connect again in Profile."
    case "SilpoToolChanged":
      return "Silpo changed this operation, so it is switched off until it is reviewed. Do not retry."
    case "SilpoInvalidInput":
      return "Silpo input is invalid. Check the query, product ids and quantities."
  }
}
