import { type ModelFailure, modelOutcomeOf } from "@refood/domain"
import type { AiError } from "effect/ai"

export const modelFailureOf = (error: AiError.AiError): ModelFailure | "quotaExhausted" | "replyIncomplete" =>
  modelOutcomeOf(error.reason)
