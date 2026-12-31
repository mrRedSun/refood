import { assert, describe, it } from "@effect/vitest"
import { Effect, Fiber, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { TelegramApi, TelegramApiLive } from "../src/telegram/TelegramApi.ts"

/** A Telegram that gives the queued answers in order and records which methods were called. */
const fakeTelegram = (answers: unknown[], calls: string[]) =>
  TelegramApiLive({ apiUrl: "https://telegram.test", token: Redacted.make("123:secret") }).pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.sync(() => {
            calls.push(url.pathname.split("/").at(-1) ?? "")
            return HttpClientResponse.fromWeb(request, Response.json(answers.shift()))
          })
        )
      )
    )
  )

const tooMany = { ok: false, error_code: 429, parameters: { retry_after: 7 } }
const sent = { ok: true, result: { message_id: 5 } }
const hello = { chatId: 1, threadId: Option.none(), html: "hi" }

describe("the Telegram client", () => {
  it.effect("waits as long as retry_after says before it sends again", () => {
    const calls: string[] = []
    return Effect.gen(function* () {
      const api = yield* TelegramApi
      const fiber = yield* Effect.forkChild(api.send(hello))
      yield* TestClock.adjust("6 seconds")
      assert.strictEqual(calls.length, 1)
      yield* TestClock.adjust("1 second")
      assert.strictEqual((yield* Fiber.join(fiber)).messageId, 5)
      assert.deepStrictEqual(calls, ["sendMessage", "sendMessage"])
    }).pipe(Effect.provide(fakeTelegram([tooMany, sent], calls)))
  })

  it.effect("does not wait out a rate limit for a progress line, and treats an unchanged edit as done", () => {
    const calls: string[] = []
    const unchanged = { ok: false, error_code: 400, description: "Bad Request: message is not modified" }
    return Effect.gen(function* () {
      const api = yield* TelegramApi
      const error = yield* Effect.flip(api.editOnce({ chatId: 1, messageId: 2 }, "x"))
      assert.strictEqual(error._tag, "TelegramRateLimited")
      yield* api.edit({ chatId: 1, messageId: 2 }, "x")
      assert.strictEqual(calls.length, 2)
    }).pipe(Effect.provide(fakeTelegram([tooMany, unchanged], calls)))
  })

  it.effect("keeps the token out of its errors", () =>
    Effect.gen(function* () {
      const api = yield* TelegramApi
      const error = yield* Effect.flip(api.getMe)
      assert.strictEqual(error._tag, "TelegramUnreachable")
      assert.notInclude(JSON.stringify(error), "secret")
    }).pipe(Effect.provide(fakeTelegram(["garbage"], [])))
  )
})
