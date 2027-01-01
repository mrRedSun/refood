import type { ModelFailure } from "@refood/domain"
import type { AiError } from "effect/ai"

/** The one place the model provider's errors become what a Member is told. */
export const modelFailureOf = (error: AiError.AiError): ModelFailure | "quotaExhausted" | "replyIncomplete" => {
  const { reason } = error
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
