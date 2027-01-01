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
    case "InternalProviderError":
    case "UnknownError":
      return "modelBroken"
    case "QuotaExhaustedError":
      return "quotaExhausted"
    // The provider would not write this answer. Neither side is at fault.
    case "ContentPolicyError":
      return "replyIncomplete"
    case "AuthenticationError":
    case "InvalidRequestError":
    case "InvalidUserInputError":
    case "RequestRejectedError":
    case "InvalidResponseError":
    case "InvalidOutputError":
    case "StructuredOutputError":
    case "UnsupportedSchemaError":
    case "ToolNotFoundError":
    case "ToolParameterValidationError":
    case "InvalidToolResultError":
    case "ToolResultEncodingError":
    case "ToolConfigurationError":
    case "ToolkitRequiredError":
      return "modelRefused"
  }
}
