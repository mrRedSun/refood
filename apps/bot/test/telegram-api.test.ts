import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import {
  TelegramApi,
  TelegramApiLive,
  telegramCause,
  TelegramRateLimited,
  TelegramRejected,
  TelegramUnreachable
} from "../src/telegram/TelegramApi.ts"

/** A Telegram that gives the queued answers in order and records which methods were called. */
const fakeTelegram = (answers: unknown[], calls: string[], bodies: unknown[] = []) =>
  TelegramApiLive({ apiUrl: "https://telegram.test", token: Redacted.make("123:secret") }).pipe(
    Layer.provide(
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make((request, url) =>
          Effect.sync(() => {
            calls.push(url.pathname.split("/").at(-1) ?? "")
            if (request.body._tag === "Uint8Array") {
              bodies.push(JSON.parse(new TextDecoder().decode(request.body.body)))
            }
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

  it.effect("shows typing in the thread, and gives each button a row", () => {
    const calls: string[] = []
    const bodies: unknown[] = []
    return Effect.gen(function* () {
      const api = yield* TelegramApi
      yield* api.typing(1, Option.some(5))
      yield* api.send({
        ...hello,
        threadId: Option.some(5),
        buttons: [
          { text: "Link", url: "https://refood.test/a" },
          { text: "Undo", data: "u:1" }
        ]
      })
      assert.deepStrictEqual(calls, ["sendChatAction", "sendMessage"])
      assert.deepStrictEqual(bodies[0], { chat_id: 1, message_thread_id: 5, action: "typing" })
      assert.include(JSON.stringify(bodies[1]), '"message_thread_id":5')
      assert.include(
        JSON.stringify(bodies[1]),
        '"inline_keyboard":[[{"text":"Link","url":"https://refood.test/a"}],[{"text":"Undo","callback_data":"u:1"}]]'
      )
    }).pipe(Effect.provide(fakeTelegram([{ ok: true, result: true }, sent], calls, bodies)))
  })

  it.effect("sends outside the thread when the thread is gone", () => {
    const calls: string[] = []
    const bodies: unknown[] = []
    const gone = { ok: false, error_code: 400, description: "Bad Request: message thread not found" }
    return Effect.gen(function* () {
      const api = yield* TelegramApi
      yield* api.send({ ...hello, threadId: Option.some(5) })
      assert.strictEqual(calls.length, 2)
      assert.notInclude(JSON.stringify(bodies[1]), "message_thread_id")
    }).pipe(Effect.provide(fakeTelegram([gone, sent], calls, bodies)))
  })
})

describe("a failed Telegram call", () => {
  it("names whose side it is on", () => {
    const table = [
      [new TelegramUnreachable({}), "Silent"],
      [new TelegramUnreachable({ status: 502 }), "Broken"],
      [new TelegramUnreachable({ status: 200 }), "Refused"],
      [new TelegramRateLimited({ retryAfter: Duration.seconds(7) }), "Busy"],
      [new TelegramRejected({ code: 403, reason: "forbidden" }), "NeedsMember"],
      [new TelegramRejected({ code: 400, reason: "other" }), "Refused"],
      [new TelegramRejected({ code: 500, reason: "other" }), "Broken"]
    ] as const
    for (const [error, cause] of table) {
      assert.strictEqual(telegramCause(error)._tag, cause, error._tag)
    }
  })

  it.effect("names refood on calls and file downloads", () => {
    const agents: (string | undefined)[] = []
    const layer = TelegramApiLive({ apiUrl: "https://telegram.test", token: Redacted.make("123:secret") }).pipe(
      Layer.provide(
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) =>
            Effect.sync(() => {
              agents.push(request.headers["user-agent"])
              return HttpClientResponse.fromWeb(
                request,
                Response.json({ ok: true, result: { file_path: "photo.jpg" } })
              )
            })
          )
        )
      )
    )
    return Effect.gen(function* () {
      yield* (yield* TelegramApi).download("file", 1_000)
      assert.deepStrictEqual(agents, ["refood/1.0.0", "refood/1.0.0"])
    }).pipe(Effect.provide(layer))
  })
})
