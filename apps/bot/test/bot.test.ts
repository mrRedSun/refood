import { assert, describe, it } from "@effect/vitest"
import { ChatCardId, MediaId, RecipeContent, ToolCard } from "@refood/domain"
import { Deferred, Effect, Option, Schema, Stream } from "effect"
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
        assert.strictEqual(
          world.posted.at(-1)?.text,
          "Something went wrong inside refood. This is our fault, not yours. Try again in a minute."
        )
      })
    )
  })

  it.effect("says how long a video may be", () => {
    const world = linked()
    world.importRun = () => Stream.make({ _tag: "Failed", reason: "tooLong", maxVideoSeconds: 240 } as const)
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, reel))
        assert.strictEqual(world.posted.at(-1)?.text, "The video is too long to import. It can be up to 4 min.")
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

  it.effect("sends a suggested Recipe whole, after its photo, and saves it from its button", () => {
    const world = makeWorld()
    const member = memberOf("Olena")
    world.members.set(olena.id, member)
    const card = ToolCard.cases.Suggestion.make({
      content: Schema.decodeUnknownSync(Schema.toType(RecipeContent))({
        title: "Buttered <beets>",
        locale: "en",
        servings: 2,
        totalMinutes: 25,
        ingredients: [
          {
            name: "Beetroot",
            amount: Option.some({ quantity: 400, unit: "g" }),
            confidence: Option.none(),
            grams: Option.none(),
            nutrition: Option.none(),
            note: "peeled"
          }
        ],
        steps: [
          {
            title: "Glaze",
            text: "Cook until tender.",
            timerSeconds: Option.some(1200),
            heat: { _tag: "Hob", level: "low" },
            doneWhen: "A knife goes through.",
            uses: [{ ingredient: 0, amount: { quantity: 400, unit: "g" } }]
          }
        ]
      }),
      photo: Option.some({
        mediaId: MediaId.make("8d7a1c52-19b7-4f0e-9a43-2d3b6c5e7f10"),
        source: "openverse",
        license: "CC-BY",
        sourceUrl: "https://photos.example/beets",
        author: "Test Author"
      }),
      savedAs: Option.none()
    })
    const id = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70")
    // The same card shown again under its id replaces itself.
    world.turn = () =>
      Stream.make(
        { _tag: "Card", id, card: { ...card, photo: Option.none() } },
        { _tag: "Card", id, card },
        { _tag: "Done" }
      )
    return inWorld(
      world,
      Effect.gen(function* () {
        yield* deliver(message(olena, "something with beets"))
        const [photo, recipe, ...rest] = world.posted.filter((post) => post.kind !== "edit").slice(1)
        assert.strictEqual(rest.length, 0)
        assert.strictEqual(photo?.kind, "photo")
        assert.include(photo?.text ?? "", "Photo: Test Author · CC-BY · https://photos.example/beets")
        for (const line of [
          "<b>Buttered &lt;beets&gt;</b>",
          "Total 25 min",
          "• Beetroot — 400 g, peeled",
          "1. <b>Glaze</b>. Cook until tender. <i>(low heat, 20 min)</i>",
          "<i>In this step: Beetroot 400 g</i>",
          "<i>Done when: A knife goes through.</i>"
        ]) {
          assert.include(recipe?.text ?? "", line)
        }
        assert.deepStrictEqual(recipe?.buttons, [{ text: "Save recipe", data: `s:${id}` }])

        yield* deliver(tap(olena, `s:${id}`))
        assert.deepStrictEqual(world.savedCards, [`${member.id}:${id}`])
        assert.deepStrictEqual(world.posted.at(-1)?.buttons, [{ text: "Undo", data: `u:${checkpoint}` }])
      })
    )
  })
})
