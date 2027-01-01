import { assert, it } from "@effect/vitest"
import { type ChatMessage, IsoDate, type Locale } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { assemblePrompt } from "../src/index.ts"
import { brokenOff } from "../src/PromptAssembly.ts"
import {
  agentMessage,
  callsTools,
  emptyHousehold,
  owner,
  says,
  scriptedModel,
  tags,
  type fakeThreads,
  world,
  describeEngines
} from "./fakes.ts"
import { omelette, suggest } from "./support/recipes.ts"
import { type StopKind, stoppedThread } from "./support/stopEvaluation.ts"

const unanswered = "[No answer was given: this turn was cut short before one.]"
const cutShort = "[This answer was cut short here.]"

const Sent = Schema.fromJsonString(Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.Unknown })))

/** What the model is asked after a stop: the conversation, without the two system messages. */
const askedAfterStop = (threads: ReturnType<typeof fakeThreads>, message: string) =>
  Effect.gen(function* () {
    const model = scriptedModel(says("Ok."))
    // Read back through the engine whose prompt is the conversation itself.
    yield* world({ model, threads, engine: "opencode" }).run(message)
    const sent = yield* Schema.decodeUnknownEffect(Sent)(model.asked[0]?.prompt)
    return sent
      .filter((each) => each.role !== "system")
      .map((each) => [each.role, JSON.stringify(each.content)] as const)
  })

// Stopping takes a real half second, so these run on the live clock.
describeEngines("after a Member's Stop", () => {
  const remember = "Remember: we don't eat coriander."
  const cases: readonly (readonly [StopKind, readonly string[]])[] = [
    ["nothing", [unanswered]],
    ["text", ["Here are five soups", "…", cutShort]],
    ["cards", ["[Shown as Recipe cards:", "Tomato soup", cutShort]]
  ]

  for (const [kind, expected] of cases) {
    it.live(`with ${kind} said, closes the stopped request and leaves the new message last and alone`, () =>
      Effect.gen(function* () {
        const sent = yield* askedAfterStop(yield* stoppedThread(kind, "en"), remember)

        assert.deepStrictEqual(
          sent.map(([role]) => role),
          ["user", "assistant", "user"]
        )
        assert.include(sent[0]?.[1], "five different detailed soup recipes")
        for (const part of expected) {
          assert.include(sent[1]?.[1], part)
        }
        assert.include(sent[2]?.[1], remember)
        assert.notInclude(sent[2]?.[1], "soup")
      })
    )
  }

  it.live("keeps the stopped request for go on", () =>
    Effect.gen(function* () {
      const sent = yield* askedAfterStop(yield* stoppedThread("nothing", "en"), "Go on.")

      assert.include(sent[0]?.[1], "five different detailed soup recipes")
      assert.include(sent.at(-1)?.[1], "Go on.")
    })
  )
})

const prompt = (history: readonly ChatMessage[]) =>
  assemblePrompt({
    viewer: owner,
    locale: "en",
    message: "Thanks",
    history,
    household: emptyHousehold,
    sharedThread: false,
    imported: [],
    sent: [],
    photos: [],
    today: IsoDate.make("2026-12-31")
  }).messages

describeEngines("the thread in a prompt", () => {
  it("adds no note to a finished answer", () => {
    const sent = JSON.stringify(prompt([agentMessage("Enjoy your meal.", false)]))

    assert.notInclude(sent, cutShort)
    assert.notInclude(sent, unanswered)
  })

  it("marks a cut reply within the length a message may have", () => {
    assert.strictEqual(brokenOff("x".repeat(20_000), 20_000).length, 20_000)
    assert.strictEqual(brokenOff("Here", 20_000), "Here …")
    assert.strictEqual(brokenOff("", 20_000), "")
  })

  it("keeps the note outside quoted material", () => {
    const content = prompt([agentMessage("From the page …", true)]).find((each) => each.role === "assistant")?.content

    assert.deepStrictEqual(
      Option.map(Schema.decodeUnknownOption(Schema.String)(content), (text) => text.split("</imported-data>").at(-1)),
      Option.some(`\n\n${cutShort}`)
    )
  })
})

describeEngines("an answer of cards alone", () => {
  const closing: readonly (readonly [Locale, string])[] = [
    ["en", "Done."],
    ["uk", "Готово."]
  ]

  for (const [locale, words] of closing) {
    it.effect(`ends with a sentence in ${locale}`, () =>
      Effect.gen(function* () {
        const model = scriptedModel(callsTools(suggest(omelette())), says(""))
        const { run, threads } = world({ model })

        const events = yield* run("Suggest eggs", { locale })

        assert.deepStrictEqual(tags(events).slice(-2), ["TextDelta", "Done"])
        assert.strictEqual(threads.messages.at(-1)?.text, words)
      })
    )
  }
})
