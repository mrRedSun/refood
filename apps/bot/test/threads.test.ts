import { assert, describe, it } from "@effect/vitest"
import type { AgentEvent } from "@refood/domain"
import { Effect, Stream } from "effect"
import { TestClock } from "effect/testing"
import type { Bot } from "../src/Bot.ts"
import { BotUnderTest, checkpoint, deliver, makeWorld, memberOf, type World } from "./support/world.ts"
import { inThread, message, olena, petro, tap } from "./support/updates.ts"

const inWorld = <A, E>(world: World, test: Effect.Effect<A, E, Bot>) => test.pipe(Effect.provide(BotUnderTest(world)))

const linked = () => {
  const world = makeWorld()
  world.members.set(olena.id, memberOf("Olena"))
  return world
}

const nobody = undefined

describe("/start from someone not linked", () => {
  for (const [name, extra, thread] of [
    ["without a thread", {}, nobody],
    ["in a thread", inThread(5), 5]
  ] as const) {
    it.effect(`${name} says how to link, in their language, with the buttons`, () => {
      const world = makeWorld()
      return inWorld(
        world,
        Effect.gen(function* () {
          yield* deliver(message(petro, "/start", extra))
          assert.strictEqual(world.posted.length, 1)
          const [reply] = world.posted
          assert.strictEqual(reply?.chatId, petro.id)
          assert.strictEqual(reply?.threadId, thread)
          assert.include(reply?.text ?? "", "ще не прив")
          assert.deepStrictEqual(reply?.buttons, [
            { text: "Прив’язати Telegram", url: "https://refood.test/telegram/link/token-for-222" },
            { text: "Під’єднання", url: "https://refood.test/profile" }
          ])
        })
      )
    })
  }
})

describe("any private message from someone not linked", () => {
  it.effect("is answered, whatever it holds", () => {
    const world = makeWorld()
    const nothingToRead = { text: undefined }
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "", { ...nothingToRead, sticker: { file_id: "s" } }))
        yield* deliver(message(olena, "", { ...nothingToRead, voice: { file_id: "v" } }))
        yield* deliver(message(olena, "/nonsense"))
        yield* deliver(message(olena, "/reset"))
        assert.strictEqual(world.posted.filter((post) => post.text.includes("not linked")).length, 4)
      })
    )
  })

  it.effect("hears nothing for Telegram's own note that a thread was opened", () => {
    const world = makeWorld()
    return inWorld(
      world,
      Effect.gen(function* () {
        const note = { text: undefined, forum_topic_created: { name: "New chat", icon_color: 0 }, ...inThread(5) }
        yield* deliver(message(olena, "", note))
        assert.strictEqual(world.posted.length, 0)
        assert.strictEqual(world.issued.length, 0)
      })
    )
  })

  it.effect("gets the addresses as text when Telegram refuses them as buttons", () => {
    const world = makeWorld()
    world.refuseLinks = true
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "/start"))
        assert.include(world.posted[0]?.text ?? "", "https://refood.test/telegram/link/token-for-111")
        assert.include(world.posted[0]?.text ?? "", "https://refood.test/profile")
      })
    )
  })

  it.effect("is answered even while the database is down", () => {
    const world = makeWorld()
    world.linksDown = true
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "/start", inThread(5)))
        assert.strictEqual(world.posted[0]?.threadId, 5)
        assert.include(world.posted[0]?.text ?? "", "try again")
        assert.deepStrictEqual(world.posted[0]?.buttons, [{ text: "Connections", url: "https://refood.test/profile" }])
      })
    )
  })

  it.effect("is told it is linked in the thread they last wrote in", () => {
    const world = makeWorld()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "/start", inThread(5)))
        yield* deliver(message(olena, "hello?", inThread(9)))
        world.members.set(olena.id, memberOf("Olena"))
        yield* TestClock.adjust("3 seconds")
        assert.deepStrictEqual(
          world.posted.filter((post) => post.text.includes("is linked")).map((post) => post.threadId),
          [9]
        )
      })
    )
  })
})

describe("a link that was used", () => {
  it.effect("is not handed out again after the Member unlinks in the web app", () => {
    const world = makeWorld()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "/start"))
        world.members.set(olena.id, memberOf("Olena"))
        yield* TestClock.adjust("3 seconds")
        world.members.delete(olena.id)
        yield* deliver(message(olena, "/start"))
        assert.strictEqual(world.issued.length, 2)
      })
    )
  })
})

/** A turn that says one half, takes four seconds, then says the rest and records a change. */
const slowTurn = (): Stream.Stream<AgentEvent> =>
  Stream.concat(
    Stream.make<readonly AgentEvent[]>({ _tag: "TextDelta", text: "Beetroot, " }),
    Stream.unwrap(
      Effect.as(
        Effect.sleep("4 seconds"),
        Stream.make<readonly AgentEvent[]>(
          { _tag: "TextDelta", text: "dill." },
          { _tag: "Checkpoint", checkpointId: checkpoint },
          { _tag: "Done" }
        )
      )
    )
  )

describe("a linked Member in threads mode", () => {
  it.effect("is answered to /start with and without a thread", () => {
    const world = linked()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "/start"))
        yield* deliver(message(olena, "/start", inThread(5)))
        assert.deepStrictEqual(
          world.posted.map((post) => [post.threadId, post.text.startsWith("Send a YouTube")]),
          [
            [nobody, true],
            [5, true]
          ]
        )
      })
    )
  })

  it.effect("gets the status, typing, streamed edits, answer and button in the thread they wrote in", () => {
    const world = linked()
    world.turn = slowTurn
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "what goes into borshch?", inThread(5)))
        yield* TestClock.adjust("2 seconds")
        assert.deepStrictEqual(
          world.posted.map((post) => [post.kind, post.threadId, post.text]),
          [
            ["send", 5, "Thinking…"],
            ["edit", 5, "Beetroot, "]
          ]
        )
        yield* TestClock.adjust("5 seconds")
        const last = world.posted.at(-1)
        assert.deepStrictEqual([last?.kind, last?.threadId, last?.text], ["edit", 5, "Beetroot, dill."])
        assert.deepStrictEqual(last?.buttons, [{ text: "Undo", data: `u:${checkpoint}` }])
        assert.isAtLeast(world.typing.length, 1)
        assert.isTrue(world.typing.every((thread) => thread === 5))
        // Typing stops with the turn.
        const shown = world.typing.length
        yield* TestClock.adjust("1 minute")
        assert.strictEqual(world.typing.length, shown)
      })
    )
  })

  it.effect("has a conversation in each thread, and one outside them", () => {
    const world = linked()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "one", inThread(5)))
        yield* deliver(message(olena, "two", inThread(9)))
        yield* deliver(message(olena, "three", inThread(5)))
        yield* deliver(message(olena, "four"))
        assert.deepStrictEqual(world.conversations, [
          "telegram:111:5",
          "telegram:111:9",
          "telegram:111:5",
          "telegram:111:0"
        ])
      })
    )
  })

  it.effect("is told what the bot can read when a message holds none of it", () => {
    const world = linked()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "", { text: undefined, voice: { file_id: "v" }, ...inThread(5) }))
        yield* deliver(tap(olena, "a:unknown", undefined, inThread(5)))
        assert.strictEqual(world.turns.length, 0)
        assert.deepStrictEqual(
          world.posted.filter((post) => post.kind === "send").map((post) => post.threadId),
          [5, 5]
        )
        assert.include(world.posted[0]?.text ?? "", "text, links and photos")
      })
    )
  })
})
