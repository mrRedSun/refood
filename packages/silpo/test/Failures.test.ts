import { assert, describe, it } from "@effect/vitest"
import { outageText, ServiceCause } from "@refood/domain"
import { Effect, Layer, Logger, References } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { SilpoClient, SilpoUnavailable, silpoCause } from "../src/index.ts"
import { makeState } from "./support/FakeSilpo.ts"
import { KEYS, makeStores, OKSANA, settingsFor, testLayer } from "./support/Fakes.ts"

type Reason = SilpoUnavailable["reason"]

const table: readonly (readonly [Reason, number | undefined, ServiceCause["_tag"]])[] = [
  ["Timeout", undefined, "Silent"],
  ["Network", undefined, "Silent"],
  ["Metadata", 403, "Refused"],
  ["Metadata", undefined, "Refused"],
  ["Registration", 400, "Refused"],
  ["HttpStatus", 401, "Refused"],
  ["HttpStatus", 429, "Busy"],
  ["HttpStatus", 503, "Broken"],
  ["TokenEndpoint", 500, "Broken"],
  ["ResponseTooLarge", undefined, "Refused"],
  ["MalformedResponse", undefined, "Refused"],
  ["ProtocolVersion", undefined, "Refused"],
  ["RpcError", undefined, "Refused"],
  ["InputRequired", undefined, "Refused"],
  ["ToolFailed", undefined, "Unclear"],
  ["HttpStatus", 408, "Silent"],
  ["RefreshBusy", undefined, "Internal"],
  ["SessionExpired", undefined, "Internal"],
  ["Store", undefined, "Internal"]
]

describe("what a Silpo failure is", () => {
  it("names whose side each one is on", () => {
    for (const [reason, status, cause] of table) {
      const error = new SilpoUnavailable({ reason, ...(status === undefined ? {} : { status }) })
      assert.strictEqual(silpoCause(error)._tag, cause, `${reason} ${String(status)}`)
    }
  })

  it("never says Silpo is not answering when it did, and asks to try again only where that helps", () => {
    for (const [reason, status] of table) {
      const cause = silpoCause(new SilpoUnavailable({ reason, ...(status === undefined ? {} : { status }) }))
      const [en, uk] = [outageText("silpo", cause, "en"), outageText("silpo", cause, "uk")]
      assert.strictEqual(en.includes("isn't answering"), cause._tag === "Silent", reason)
      assert.strictEqual(uk.includes("не відповідає"), cause._tag === "Silent", reason)
      assert.strictEqual(en.includes("Try again"), cause._tag !== "Refused", reason)
      assert.strictEqual(uk.includes("Спробуйте"), cause._tag !== "Refused", reason)
    }
  })

  it.effect("logs one warning with the cause, reason and status when a request is refused", () => {
    const refusing = Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response("refused", { status: 403 })))
      )
    )
    const layer = SilpoClient.layer.pipe(
      Layer.provide(Layer.merge(testLayer(makeState(), makeStores(), settingsFor(KEYS)), refusing))
    )
    const logged: unknown[] = []
    const capture = Logger.layer([
      Logger.make(({ fiber, message }) => {
        logged.push({ message, ...fiber.getRef(References.CurrentLogAnnotations) })
      })
    ])
    return Effect.gen(function* () {
      const client = yield* SilpoClient
      yield* Effect.flip(client.startAuthorization(OKSANA))
      assert.deepStrictEqual(logged, [
        {
          message: ["An outside request failed"],
          service: "silpo",
          cause: "Refused",
          status: 403,
          operation: "connect",
          reason: "Metadata"
        }
      ])
    }).pipe(Effect.provide(layer), Effect.provide(capture))
  })
})
