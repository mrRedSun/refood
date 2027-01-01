import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { TestClock } from "effect/testing"
import { Bot } from "../src/Bot.ts"
import { PollHealth } from "../src/Health.ts"
import { Identity, poll } from "../src/Poller.ts"
import type { Incoming } from "../src/Router.ts"
import { TelegramApi, TelegramUnreachable } from "../src/telegram/TelegramApi.ts"
import { bot, message, olena } from "./support/updates.ts"

describe("long polling", () => {
  it.effect("backs off after a failure, and acknowledges an update it cannot read", () => {
    const offsets: number[] = []
    const dispatched: Incoming[] = []
    const known = message(olena, "/help")
    const batches = [
      Effect.fail(new TelegramUnreachable({})),
      Effect.succeed([{ update_id: 9000, message: { unknown: true } }, known])
    ]
    const unused = Effect.die(new Error("Not part of this test"))
    const services = Layer.mergeAll(
      Layer.succeed(TelegramApi, {
        getMe: Effect.succeed(bot),
        getUpdates: (offset) =>
          Effect.suspend(() => {
            offsets.push(offset)
            return batches.shift() ?? Effect.never
          }),
        send: () => unused,
        sendPhoto: () => unused,
        edit: () => unused,
        editOnce: () => unused,
        answerCallback: () => unused,
        typing: () => unused,
        download: () => unused
      }),
      Layer.succeed(Bot, { dispatch: (incoming) => Effect.sync(() => void dispatched.push(incoming)) }),
      PollHealth.layer,
      Identity.layer
    )
    return Effect.gen(function* () {
      yield* Effect.forkChild(poll)
      yield* TestClock.adjust("999 millis")
      assert.deepStrictEqual(offsets, [0])
      yield* TestClock.adjust("1 milli")
      assert.deepStrictEqual(offsets, [0, 0, 9001])
      assert.deepStrictEqual(
        dispatched.map((incoming) => incoming.command._tag),
        ["Help"]
      )
    }).pipe(Effect.provide(services))
  })

  it.effect("answers what waited while the bot was down, unless it is over a day old", () => {
    const dispatched: Incoming[] = []
    const hour = 3600
    const waited = [
      message(olena, "/start", { date: 1 * hour }),
      message(olena, "/help", { date: 30 * hour }),
      message(olena, "/start", { date: 47 * hour })
    ]
    const unused = Effect.die(new Error("Not part of this test"))
    const batches = [Effect.succeed(waited)]
    const services = Layer.mergeAll(
      Layer.succeed(TelegramApi, {
        getMe: Effect.succeed(bot),
        getUpdates: () => Effect.suspend(() => batches.shift() ?? Effect.never),
        send: () => unused,
        sendPhoto: () => unused,
        edit: () => unused,
        editOnce: () => unused,
        answerCallback: () => unused,
        typing: () => unused,
        download: () => unused
      }),
      Layer.succeed(Bot, { dispatch: (incoming) => Effect.sync(() => void dispatched.push(incoming)) }),
      PollHealth.layer,
      Identity.layer
    )
    return Effect.gen(function* () {
      yield* TestClock.adjust("48 hours")
      yield* Effect.forkChild(poll)
      yield* TestClock.adjust("1 milli")
      assert.deepStrictEqual(
        dispatched.map((incoming) => incoming.command._tag),
        ["Help", "Start"]
      )
    }).pipe(Effect.provide(services))
  })
})
