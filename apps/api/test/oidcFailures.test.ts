import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { OidcClient } from "../src/oidc/OidcClient.ts"
import { ApiSettings } from "../src/Settings.ts"
import { testSettings } from "./support/TestApp.ts"

/** Why discovery failed against a provider that answers with `status`, or not at all. */
const discovery = (status: number | undefined, agents: (string | undefined)[]) =>
  Effect.gen(function* () {
    const client = yield* OidcClient
    return (yield* Effect.flip(client.metadata)).failure._tag
  }).pipe(
    Effect.provide(
      OidcClient.layer.pipe(
        Layer.provide([
          Layer.succeed(ApiSettings, testSettings("https://auth.example.org")),
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) => {
              agents.push(request.headers["user-agent"])
              return status === undefined
                ? Effect.fail(
                    new HttpClientError.HttpClientError({
                      reason: new HttpClientError.TransportError({ request })
                    })
                  )
                : Effect.succeed(HttpClientResponse.fromWeb(request, new Response("nothing", { status })))
            })
          )
        ])
      )
    )
  )

describe("a failed request to the sign-in provider", () => {
  it.effect("names whose side it is on, and names refood", () =>
    Effect.gen(function* () {
      const agents: (string | undefined)[] = []
      for (const [status, cause] of [
        [undefined, "Silent"],
        [403, "Refused"],
        [429, "Busy"],
        [503, "Broken"],
        [200, "Refused"]
      ] as const) {
        assert.strictEqual(yield* discovery(status, agents), cause, String(status))
      }
      assert.deepStrictEqual([...new Set(agents)], ["refood/1.0.0"])
    })
  )
})
