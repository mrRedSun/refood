import { assert, describe, it } from "@effect/vitest"
import { AiError } from "effect/ai"
import { modelFailureOf } from "../src/ModelFailure.ts"

const failed = (reason: AiError.AiErrorReason) =>
  modelFailureOf(new AiError.AiError({ module: "Test", method: "call", reason }))

describe("a failed model call", () => {
  it("names whose side it is on", () => {
    const table = [
      [new AiError.RateLimitError({}), "modelBusy"],
      [new AiError.QuotaExhaustedError({}), "quotaExhausted"],
      [new AiError.InternalProviderError({ description: "x" }), "modelBroken"],
      [new AiError.UnknownError({}), "modelBroken"],
      [new AiError.AuthenticationError({ kind: "InvalidKey" }), "modelRefused"],
      [new AiError.InvalidRequestError({}), "modelRefused"],
      [new AiError.InvalidOutputError({ description: "x" }), "modelBroken"],
      [new AiError.InvalidResponseError({ description: "x" }), "modelBroken"],
      [new AiError.StructuredOutputError({ description: "x", responseText: "x" }), "modelBroken"],
      [new AiError.ToolNotFoundError({ toolName: "x", availableTools: [] }), "replyIncomplete"],
      [new AiError.ToolParameterValidationError({ toolName: "x", description: "x" }), "replyIncomplete"],
      [new AiError.ContentPolicyError({ description: "x" }), "replyIncomplete"]
    ] as const
    for (const [reason, failure] of table) {
      assert.strictEqual(failed(reason), failure, reason._tag)
    }
  })
})
