import { assert, describe, it } from "@effect/vitest"
import { ChatStoreUnavailable } from "@refood/domain"
import { AiError } from "effect/ai"
import { diagnose } from "../src/Diagnosis.ts"

const secret = "I am allergic to walnuts"

const aiError = (reason: AiError.AiErrorReason) => AiError.make({ module: "test", method: "streamText", reason })

describe("diagnose", () => {
  it("names a provider's refusal by tag, code and status, without what it says", () => {
    const text = diagnose(
      aiError(
        new AiError.InvalidRequestError({
          description: `Bad prompt: ${secret}`,
          metadata: { openai: { errorCode: "context_length_exceeded", errorType: "invalid_request_error" } },
          http: { response: { status: 400, headers: { "x-key": secret } }, body: secret }
        })
      )
    )
    assert.include(
      text,
      "AiError > InvalidRequestError code=context_length_exceeded type=invalid_request_error status=400"
    )
    assert.notInclude(text, "walnuts")
  })

  it("tells a wrong key and a broken connection apart", () => {
    assert.include(diagnose(aiError(new AiError.AuthenticationError({ kind: "InvalidKey" }))), "kind=InvalidKey")
    const refused = Object.assign(new Error(`connect to ${secret}`), { code: "ECONNREFUSED" })
    const text = diagnose(
      aiError(
        new AiError.NetworkError({
          reason: "TransportError",
          method: "POST",
          url: `https://model.example/?key=${secret}`,
          cause: refused
        })
      )
    )
    assert.include(text, "NetworkError reason=TransportError > Error code=ECONNREFUSED at ")
    assert.notInclude(text, "walnuts")
    assert.notInclude(text, "model.example")
  })

  it("follows a storage failure to its cause and where it was thrown", () => {
    const text = diagnose(new ChatStoreUnavailable({ cause: new TypeError(secret) }))
    assert.match(text, /^ChatStoreUnavailable > TypeError at \S+Diagnosis\.test\.ts:\d+:\d+$/u)
  })

  it("answers for anything that can be thrown", () => {
    const loop: { cause?: unknown } = {}
    loop.cause = loop
    for (const thrown of [undefined, null, secret, 7, {}, loop, { code: secret, _tag: secret }]) {
      assert.strictEqual(diagnose(thrown), "unknown")
    }
  })
})
