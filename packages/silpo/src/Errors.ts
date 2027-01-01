import { causeOfStatus, ServiceCause, SilpoConnectionId } from "@refood/domain"
import { Schema } from "effect"

// Errors that leave packages/silpo. None carries a token, a URL or Silpo's own error text, so each
// can be logged by tag and sent over HTTP or MCP as it is.

/**
 * Silpo could not be reached or answered in a way refood does not accept. Safe to try again later.
 * `code` is the JSON-RPC error code Silpo answered with, where it sent one (never its message), so
 * a refused protocol version (-32022) can be told apart from a failed call. `status` is the HTTP
 * status of an answer refood turned away (never its body).
 */
export class SilpoUnavailable extends Schema.TaggedError<SilpoUnavailable>()("SilpoUnavailable", {
  reason: Schema.Literals([
    "Timeout",
    "Network",
    "HttpStatus",
    "ResponseTooLarge",
    "MalformedResponse",
    "ProtocolVersion",
    "RpcError",
    "InputRequired",
    "ToolFailed",
    "Metadata",
    "Registration",
    "TokenEndpoint",
    "RefreshBusy",
    "SessionExpired",
    "Store"
  ]),
  code: Schema.optionalKey(Schema.Int),
  status: Schema.optionalKey(Schema.Int),
  retryAfterSeconds: Schema.optionalKey(Schema.Int)
}) {}

/** Whose side a failure is on: the one place Silpo's failures become a `ServiceCause`. */
export const silpoCause = (error: SilpoUnavailable): ServiceCause => {
  switch (error.reason) {
    case "Timeout":
    case "Network":
      return ServiceCause.cases.Silent.make({})
    case "ToolFailed":
      return ServiceCause.cases.Unclear.make({})
    case "RefreshBusy":
    case "SessionExpired":
    case "Store":
      return ServiceCause.cases.Internal.make({})
    case "HttpStatus":
    case "Metadata":
    case "Registration":
    case "TokenEndpoint":
      return error.status === undefined
        ? ServiceCause.cases.Refused.make({})
        : causeOfStatus(error.status, error.retryAfterSeconds)
    case "ResponseTooLarge":
    case "MalformedResponse":
    case "ProtocolVersion":
    case "RpcError":
    case "InputRequired":
      return ServiceCause.cases.Refused.make({})
  }
}

/**
 * The SilpoConnection's tokens no longer work, or a refresh may have been lost in a crash. The
 * owning Member has to connect their Silpo account again.
 */
export class SilpoReauthorizationRequired extends Schema.TaggedError<SilpoReauthorizationRequired>()(
  "SilpoReauthorizationRequired",
  { connectionId: SilpoConnectionId }
) {}

/**
 * An allowlisted tool's name, description or schemas differ from the pinned hash, so the tool is
 * refused until a person reviews the change and updates the pin (ADR 0004). `tool` is refood's
 * method name, such as `searchProducts`.
 */
export class SilpoToolChanged extends Schema.TaggedError<SilpoToolChanged>()("SilpoToolChanged", {
  tool: Schema.String
}) {}

/**
 * The acting Member has no SilpoConnection of their own and their Household has no shared cart, or
 * the connection they named is not one they may use.
 */
export class SilpoNotConnected extends Schema.TaggedError<SilpoNotConnected>()("SilpoNotConnected", {}) {}

/**
 * The Silpo account has no active shopping cart yet (or its cart has no branch and delivery slot
 * set). Starting a cart requires choosing a delivery address and slot, which ADR 0004 excludes, so
 * the Member starts a cart in Silpo first.
 */
export class SilpoNoActiveCart extends Schema.TaggedError<SilpoNoActiveCart>()("SilpoNoActiveCart", {}) {}

/** The answer to an authorization request does not belong to the request this Member started. */
export class SilpoAuthorizationRejected extends Schema.TaggedError<SilpoAuthorizationRejected>()(
  "SilpoAuthorizationRejected",
  {
    reason: Schema.Literals(["StateMismatch", "IssuerMismatch", "MemberMismatch", "Denied", "MissingCode"])
  }
) {}

/**
 * A caller passed a value the tool's input schema refuses, such as an empty query or a negative
 * quantity. Nothing was sent to Silpo. `tool` is refood's method name.
 */
export class SilpoInvalidInput extends Schema.TaggedError<SilpoInvalidInput>()("SilpoInvalidInput", {
  tool: Schema.String
}) {}
