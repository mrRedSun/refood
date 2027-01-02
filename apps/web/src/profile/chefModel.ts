import {
  chefModelInForce,
  ClaudeModel,
  type ChefModelChoice,
  type ChefModelInForce,
  type ChefModelSettings,
  type ClaudeEffort
} from "@refood/domain"
import { Option, Schema } from "effect"

// What the Chef section shows and asks for, decided from the settings alone.

const modelNames: Readonly<Record<ClaudeModel, string>> = {
  "claude-sonnet-5-6": "Sonnet 5.6",
  "claude-opus-5-6": "Opus 5.6"
}

/** The name to show: the app's own for a model it offers, otherwise the id as the server wrote it. */
export const modelName = (model: string): string => (Schema.is(ClaudeModel)(model) ? modelNames[model] : model)

/** The models to choose from: those the app offers, and the server's own when it is another. */
export const modelOptions = (serverModel: string): readonly { readonly value: string; readonly label: string }[] =>
  [...ClaudeModel.literals, ...(Schema.is(ClaudeModel)(serverModel) ? [] : [serverModel])].map((model) => ({
    value: model,
    label: modelName(model)
  }))

export const inForce = ({ chosen, server }: ChefModelSettings): ChefModelInForce =>
  chefModelInForce(server, Option.fromNullOr(chosen))

/** Choosing a model keeps the effort in force. One the app does not offer can only be the server's. */
export const withModel = (settings: ChefModelSettings, model: string): ChefModelChoice => ({
  model: Schema.is(ClaudeModel)(model) ? model : null,
  effort: inForce(settings).effort
})

/** Choosing an effort keeps the chosen model, or goes on following the server's. */
export const withEffort = ({ chosen }: ChefModelSettings, effort: ClaudeEffort): ChefModelChoice => ({
  model: chosen?.model ?? null,
  effort
})
