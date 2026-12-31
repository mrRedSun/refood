import { assert, describe, it } from "@effect/vitest"
import { Deferred, Effect, Stream } from "effect"
import { TestClock } from "effect/testing"
import type { Bot } from "../src/Bot.ts"
import { BotUnderTest, checkpoint, deliver, makeWorld, memberOf, type World } from "./support/world.ts"
import { groupChat, inGroup, message, olena, petro, tap } from "./support/updates.ts"

const reel = "https://www.instagram.com/reel/C0abcdEfGhi/"

const inWorld = <A, E>(world: World, test: Effect.Effect<A, E, Bot>) => test.pipe(Effect.provide(BotUnderTest(world)))

const linkButtons = (userId: number) => [
  { text: "Link Telegram", url: `https://refood.test/telegram/link/token-for-${userId.toString()}` },
  { text: "Connections", url: "https://refood.test/profile" }
]

const texts = (world: World, chatId?: number) =>
  world.posted.filter((post) => chatId === undefined || post.chatId === chatId).map((post) => post.text)

describe("an unlinked sender", () => {
  it.effect("gets only the linking reply, the same link twice, and word once confirmed", () => {
    const world = makeWorld()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "what is in my plan?"))
        yield* deliver(message(olena, reel))
        assert.strictEqual(world.issued.length, 1)
        assert.strictEqual(world.turns.length + world.saved.length, 0)
        assert.strictEqual(world.posted.length, 2)
        assert.deepStrictEqual(
          world.posted.map((post) => post.buttons),
          [linkButtons(olena.id), linkButtons(olena.id)]
        )
        world.members.set(olena.id, memberOf("Olena"))
        yield* TestClock.adjust("3 seconds")
        assert.include(texts(world, olena.id).at(-1) ?? "", "linked")
      })
    )
  })

  it.effect("in a group is sent the link privately, never in the group", () => {
    const world = makeWorld()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(inGroup(petro, "/ask what is for dinner?"))
        assert.strictEqual(world.questions.length, 0)
        assert.isTrue(texts(world, groupChat.id).every((text) => !text.includes("token-for")))
        const private_ = world.posted.find((post) => post.chatId === petro.id)
        assert.include(JSON.stringify(private_?.buttons), "token-for-222")
        assert.isFalse(
          JSON.stringify(world.posted.filter((post) => post.chatId === groupChat.id)).includes("token-for")
        )
      })
    )
  })

  it.effect("cannot undo with another Member's button", () => {
    const world = makeWorld()
    world.members.set(olena.id, memberOf("Olena"))
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(tap(petro, `u:${checkpoint}`, groupChat))
        assert.strictEqual(world.reverted.length, 0)
      })
    )
  })
})

describe("a group", () => {
  it.effect("asks the culinary assistant, never the agent that knows the Household", () => {
    const world = makeWorld()
    world.members.set(olena.id, memberOf("Olena"))
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(inGroup(olena, "/ask what allergies does our household have?"))
        yield* deliver(inGroup(olena, "/reset"))
        assert.strictEqual(world.turns.length, 0)
        assert.strictEqual(world.questions.length, 1)
        assert.include(texts(world, groupChat.id), "Salt early.")
      })
    )
  })

  it.effect("imports as the sending Member", () => {
    const world = makeWorld()
    const sender = memberOf("Petro")
    world.members.set(olena.id, memberOf("Olena"))
    world.members.set(petro.id, sender)
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(inGroup(petro, `/recipe ${reel}`))
        assert.deepStrictEqual(world.saved, [`${sender.id}:Test soup`])
      })
    )
  })
})

describe("an import", () => {
  const linked = () => {
    const world = makeWorld()
    world.members.set(olena.id, memberOf("Olena"))
    return world
  }

  it.effect("edits one status message through the stages into the card with Undo", () => {
    const world = linked()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, reel))
        assert.deepStrictEqual(
          world.posted.map((post) => post.kind),
          ["send", "edit", "edit", "edit", "edit"]
        )
        assert.include(world.posted[2]?.text ?? "", "3/6")
        const card = world.posted.at(-1)
        assert.include(card?.text ?? "", "Test soup")
        assert.deepStrictEqual(card?.buttons, [{ text: "Undo", data: `u:${checkpoint}` }])
        yield* deliver(tap(olena, `u:${checkpoint}`))
        assert.strictEqual(world.reverted.length, 1)
        assert.strictEqual(world.posted.at(-1)?.text, "Undone.")
      })
    )
  })

  it.effect("sends the card as a new message when the final edit fails", () => {
    const world = linked()
    world.failEdit = (text) => text.includes("Test soup")
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, reel))
        const card = world.posted.find((post) => post.text.includes("Test soup"))
        assert.strictEqual(card?.kind, "send")
        assert.deepStrictEqual([world.posted.at(-1)?.kind, world.posted.at(-1)?.text], ["edit", "↓"])
      })
    )
  })

  it.effect("ends its status line when a photo cannot be stored", () => {
    const world = linked()
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "", { text: "", photo: [{ file_id: "f", width: 1, height: 1 }] }))
        assert.strictEqual(world.posted.at(-1)?.text, "I could not read it. It may be private or removed.")
      })
    )
  })

  it.effect("is interrupted by /reset, ends its status line, and the chat goes on", () => {
    const world = linked()
    world.importRun = () => Stream.never
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, reel))
        yield* deliver(message(olena, "queued behind the import"))
        assert.strictEqual(world.turns.length, 0)
        yield* deliver(message(olena, "/reset"))
        assert.include(texts(world), "Cancelled.")
        yield* deliver(message(olena, "and now?"))
        assert.deepStrictEqual(world.turns, ["and now?"])
      })
    )
  })
})

describe("one chat", () => {
  it.effect("answers in order while another chat runs beside it", () => {
    const world = makeWorld()
    world.members.set(olena.id, memberOf("Olena"))
    world.members.set(petro.id, memberOf("Petro"))
    return inWorld(
      world,
      Effect.gen(function* () {
        const gate = yield* Deferred.make<true>()
        world.turn = (text) =>
          text === "first"
            ? Stream.fromEffect(Effect.as(Deferred.await(gate), { _tag: "Done" as const }))
            : Stream.make({ _tag: "Done" })
        yield* deliver(message(olena, "first"))
        yield* deliver(message(olena, "second"))
        yield* deliver(message(petro, "elsewhere"))
        assert.deepStrictEqual(world.turns, ["first", "elsewhere"])
        yield* Deferred.succeed(gate, true)
        yield* deliver(message(petro, "again"))
        assert.include(world.turns, "second")
      })
    )
  })
})

describe("chat with the agent", () => {
  it.effect("escapes the answer and offers Undo for the turn's checkpoint", () => {
    const world = makeWorld()
    world.members.set(olena.id, memberOf("Olena"))
    world.turn = () =>
      Stream.make(
        { _tag: "TextDelta", text: "Use <2 eggs" },
        { _tag: "Checkpoint", checkpointId: checkpoint },
        { _tag: "Done" }
      )
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "eggs?"))
        assert.strictEqual(world.posted.at(-1)?.text, "Use &lt;2 eggs")
        assert.strictEqual(world.posted.at(-1)?.buttons[0]?.text, "Undo")
      })
    )
  })
})
