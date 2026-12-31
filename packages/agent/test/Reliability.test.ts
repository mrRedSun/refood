import { assert, describe, it } from "@effect/vitest"
import type { AgentEvent } from "@refood/domain"
import { Duration, Effect, Fiber, Layer, Logger, Option, Redacted, References, Stream } from "effect"
import { AiError, type Response } from "effect/ai"
import { TestClock } from "effect/testing"
import {
  agentMessage,
  borshch,
  callsTools,
  fakeThreads,
  finish,
  outcomes,
  says,
  scriptedModel,
  tags,
  type World,
  world
} from "./fakes.ts"
import { providerOver, scriptedHttpClient, testSettings } from "./support/FakeProvider.ts"
import { omelette, suggest } from "./support/recipes.ts"

type Part = Response.StreamPartEncoded

const parts = (...all: readonly Part[]) => Stream.fromIterable<Part>(all)

/** Sends the parts, then nothing more. */
const stalls = (...all: readonly Part[]) => parts(...all).pipe(Stream.concat(Stream.never))

const textDelta = (delta: string): Part => ({ type: "text-delta", id: "t", delta })

/** A model that sends `text` in small pieces. */
const streams = (text: string): readonly Part[] =>
  Array.from({ length: Math.ceil(text.length / 7) }, (_, index) => textDelta(text.slice(index * 7, index * 7 + 7)))

const argumentsOf = (id: string, written: string): readonly Part[] => [
  { type: "tool-params-start", id, name: "suggest_recipe" },
  ...Array.from({ length: Math.ceil(written.length / 40) }, (_, index): Part => ({
    type: "tool-params-delta",
    id,
    delta: written.slice(index * 40, index * 40 + 40)
  }))
]

const broken = Stream.fail(
  AiError.make({
    module: "test",
    method: "streamText",
    reason: new AiError.InternalProviderError({ description: "broke down" })
  })
)

const textIn = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event._tag === "TextDelta" ? [event.text] : [])).join("")

const cardsIn = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event._tag === "Card" && event.card._tag === "Suggestion" ? [event.card] : []))

const loop = "and then it is really very tasty indeed, "

/** Runs a turn while the test's clock moves past every limit. */
const overTime = (setup: World, message = "What can I cook?") =>
  Effect.gen(function* () {
    const built = world(setup)
    const fiber = yield* Effect.forkChild(built.run(message))
    for (let second = 0; second < 310; second += 5) {
      yield* TestClock.adjust("5 seconds")
    }
    return { ...built, events: yield* Fiber.join(fiber) }
  })

describe("a repeating answer", () => {
  it.effect("is cut after complete dishes, and the turn ends normally", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        parts(...argumentsOf("c1", JSON.stringify(omelette()))).pipe(
          Stream.concat(parts(...streams(`Enjoy your meal. ${loop.repeat(200)}`)))
        )
      )
      const { events, threads } = yield* overTime({ model })

      assert.deepStrictEqual(tags(events).slice(-1), ["Done"])
      assert.isBelow(textIn(events).length, 250)
      assert.strictEqual(threads.messages.at(-1)?.text, "Enjoy your meal.")
      assert.strictEqual(threads.messages.at(-1)?.cards.length, 1)
      assert.strictEqual(model.asked.length, 1)
    })
  )

  it.effect("is not asked again once shown, and only what came before it is kept", () =>
    Effect.gen(function* () {
      const model = scriptedModel(parts(...streams(`Here is an idea ${loop.repeat(200)}`)))
      const { events, threads } = yield* overTime({ model })

      assert.deepStrictEqual(events.at(-1), { _tag: "Failed", reason: "replyIncomplete" })
      assert.strictEqual(model.asked.length, 1)
      assert.strictEqual(threads.messages.at(-1)?.text, "Here is an idea …")
    })
  )

  it.effect("in a tool's arguments, before anything was shown, is asked once more", () =>
    Effect.gen(function* () {
      const written = `{"title":"Omelette","description":"${loop.repeat(100)}`
      const model = scriptedModel(
        stalls(...argumentsOf("c1", written)),
        callsTools(suggest(omelette())),
        says("There you are.")
      )
      const { events, threads } = yield* overTime({ model })

      assert.deepStrictEqual(events.at(-1), { _tag: "Done" })
      assert.strictEqual(cardsIn(events).length, 1)
      assert.strictEqual(model.asked.length, 3)
      assert.notInclude(model.asked[2]?.prompt, "really very tasty")
      assert.strictEqual(threads.messages.at(-1)?.text, "There you are.")
    })
  )

  it.effect("stored before is not put into a later prompt as it was", () =>
    Effect.gen(function* () {
      const model = scriptedModel(says("Ok."))
      yield* overTime({ model, threads: fakeThreads([agentMessage(`Sure. ${loop.repeat(100)}`, false)]) })

      assert.include(model.asked[0]?.prompt, "Sure.")
      assert.notInclude(model.asked[0]?.prompt, "really very tasty")
    })
  )
})

describe("an attempt that comes to nothing", () => {
  const cases = {
    "a silent model": Stream.never,
    "a model that only thinks": Stream.tick("5 seconds").pipe(
      Stream.map((): Part => ({ type: "reasoning-delta", id: "r", delta: `${String(Math.random())} ` }))
    ),
    "a model that breaks down": broken,
    "the output limit used up": parts(finish("length", 10)),
    "an empty answer": says(""),
    "a stream that just ends": parts()
  }

  for (const [name, script] of Object.entries(cases)) {
    it.effect(`is asked once more: ${name}`, () =>
      Effect.gen(function* () {
        const model = scriptedModel(script, says("Hello."))
        const { events } = yield* overTime({ model })

        assert.deepStrictEqual(tags(events), ["TextDelta", "Done"])
        assert.strictEqual(model.asked.length, 2)
      })
    )
  }

  it.effect("fails the turn after the second, within 200 seconds", () =>
    Effect.gen(function* () {
      const model = scriptedModel(Stream.never)
      const built = world({ model })
      const fiber = yield* Effect.forkChild(built.run("Hi"))
      yield* TestClock.adjust("61 seconds")

      assert.deepStrictEqual(yield* Fiber.join(fiber), [{ _tag: "Failed", reason: "modelUnavailable" }])
      assert.strictEqual(model.asked.length, 2)
    })
  )

  for (const [name, script] of Object.entries({
    "text was shown": stalls(textDelta("Let me")),
    "a card was shown": stalls(
      ...argumentsOf("c1", JSON.stringify(omelette())),
      ...argumentsOf("c2", '{"title":"Frittata",')
    ),
    "the output limit cut a shown answer off": parts(textDelta("Let me"), finish("length", 10))
  })) {
    it.effect(`is not repeated once ${name}`, () =>
      Effect.gen(function* () {
        const model = scriptedModel(script, says("Again."))
        const { events } = yield* overTime({ model })

        assert.strictEqual(events.at(-1)?._tag, "Failed")
        assert.strictEqual(model.asked.length, 1)
      })
    )
  }

  it.effect("after a tool ran repeats only its own model call, never the tool", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        callsTools(["update_recipe", { id: borshch, title: "Green borshch" }]),
        Stream.never,
        says("Renamed.")
      )
      const { events, kitchen } = yield* overTime({ model }, "Rename borshch")

      assert.deepStrictEqual(outcomes(events), ["update_recipe:succeeded"])
      assert.deepStrictEqual(kitchen.executed, ["update_recipe"])
      assert.strictEqual(model.asked.length, 3)
      assert.deepStrictEqual(events.at(-1), { _tag: "Done" })
    })
  )

  it.effect("is asked of the fallback model when there is one", () =>
    Effect.gen(function* () {
      const answered = {
        status: 200,
        headers: { "content-type": "text/event-stream" },
        text: `data: ${JSON.stringify({
          id: "c",
          object: "chat.completion.chunk",
          model: "other",
          created: 1_767_225_600,
          choices: [{ index: 0, delta: { content: "Hello." }, finish_reason: "stop" }]
        })}\n\ndata: [DONE]\n\n`
      }
      const http = scriptedHttpClient([{ status: 500, text: "down" }, answered])
      const model = providerOver(http.layer, {
        ...testSettings,
        retries: 0,
        fallback: Option.some({
          baseUrl: "https://payg.example.test/v1",
          apiKey: Redacted.make("fallback-key"),
          model: "other-model",
          reasoningEffort: Option.none()
        })
      })
      const limits = { silenceTimeout: Duration.minutes(2) }
      const { run } = world({ model: { layer: model.pipe(Layer.orDie), asked: [] }, limits })

      const events = yield* run("Hi")

      assert.strictEqual(textIn(events), "Hello.")
      assert.deepStrictEqual(
        http.seen.map((request) => [request.url, request.body["model"]]),
        [
          ["https://go.example.test/v1/chat/completions", testSettings.primary.model],
          ["https://payg.example.test/v1/chat/completions", "other-model"]
        ]
      )
    })
  )
})

describe("a provider that stops sending before the end", () => {
  const written = (title: string) => argumentsOf(title, JSON.stringify(omelette(title)))

  it.effect("ends the step once every call is whole, and counts its tokens", () =>
    Effect.gen(function* () {
      const model = scriptedModel(stalls(...written("Omelette")), says("Enjoy."))
      const { events } = yield* overTime({ model })

      assert.deepStrictEqual(tags(events), ["Writing", "Card", "ToolStarted", "ToolFinished", "TextDelta", "Done"])
      assert.deepStrictEqual(outcomes(events), ["suggest_recipe:succeeded"])
      assert.strictEqual(model.asked.length, 2)
    })
  )

  it.effect("waits for a second call that comes a little later", () =>
    Effect.gen(function* () {
      const later = Stream.fromEffect(Effect.sleep("2300 millis")).pipe(Stream.flatMap(() => stalls(...written("Two"))))
      const model = scriptedModel(parts(...written("One")).pipe(Stream.concat(later)), says("Enjoy."))
      const built = world({ model })
      const fiber = yield* Effect.forkChild(built.run("What can I cook?"))
      for (let tick = 0; tick < 40; tick++) {
        yield* TestClock.adjust("500 millis")
      }

      assert.strictEqual(cardsIn(yield* Fiber.join(fiber)).length, 2)
    })
  )

  it.effect("hands a refused first call back to the model", () =>
    Effect.gen(function* () {
      const unused = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const model = scriptedModel(
        stalls(...argumentsOf("c1", JSON.stringify(unused))),
        stalls(...written("Omelette")),
        stalls(textDelta("Here it is."))
      )
      const { events } = yield* overTime({ model })

      assert.deepStrictEqual(outcomes(events), ["suggest_recipe:failed", "suggest_recipe:succeeded"])
      assert.strictEqual(cardsIn(events).length, 1)
      assert.strictEqual(textIn(events), "Here it is.")
      assert.deepStrictEqual(events.at(-1), { _tag: "Done" })
      assert.strictEqual(model.asked.length, 3)
    })
  )

  it.effect("runs another tool whose arguments are whole", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        stalls(
          ...argumentsOf("c1", JSON.stringify({ id: borshch, title: "Green borshch" })).map((part) =>
            part.type === "tool-params-start" ? { ...part, name: "update_recipe" } : part
          )
        ),
        says("Renamed.")
      )
      const { events, kitchen } = yield* overTime({ model }, "Rename borshch")

      assert.deepStrictEqual(kitchen.executed, ["update_recipe"])
      assert.deepStrictEqual(events.at(-1), { _tag: "Done" })
    })
  )

  it.effect("takes text that ends a sentence as the answer, within seconds", () =>
    Effect.gen(function* () {
      const model = scriptedModel(stalls(textDelta("Rinse the rice first.")))
      const built = world({ model })
      const fiber = yield* Effect.forkChild(built.run("Rice?"))
      yield* TestClock.adjust("9 seconds")

      assert.deepStrictEqual(tags(yield* Fiber.join(fiber)), ["TextDelta", "Done"])
    })
  )
})

describe("the words around a turn's steps", () => {
  const rename = ["update_recipe", { id: borshch, title: "Green borshch" }] as const

  it.effect("are separate paragraphs", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        parts(
          textDelta("I'll rename it."),
          { type: "tool-call", id: "a", name: rename[0], params: rename[1] },
          finish("tool-calls", 10)
        ),
        parts(textDelta("\n"), textDelta("Done."), finish("stop", 10))
      )
      const { events, threads } = yield* overTime({ model })

      assert.strictEqual(textIn(events), "I'll rename it.\n\nDone.")
      assert.strictEqual(threads.messages.at(-1)?.text, "I'll rename it.\n\nDone.")
    })
  )

  it.effect("leave out the talk before a correction, and the log names only the rules", () =>
    Effect.gen(function* () {
      const unused = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const model = scriptedModel(
        callsTools(suggest(unused)),
        parts(
          textDelta("A check failed, fixing it."),
          { type: "tool-call", id: "b", name: "suggest_recipe", params: omelette() },
          finish("tool-calls", 10)
        ),
        says("Here it is.")
      )
      const logged: unknown[] = []
      const logger = Logger.make(({ message }) => void logged.push(message))
      const { events } = yield* overTime({ model }).pipe(
        Effect.provide(Logger.layer([logger])),
        Effect.provideService(References.MinimumLogLevel, "Info")
      )

      assert.strictEqual(textIn(events), "Here it is.")
      assert.include(model.asked[1]?.prompt, "Not shown: ")
      assert.include(model.asked[1]?.prompt, "Correct these and call again for this dish only")
      assert.include(
        JSON.stringify(logged),
        JSON.stringify({ tool: "suggest_recipe", rules: { "unused-ingredient": 1 } })
      )
      assert.notInclude(JSON.stringify(logged), "dill")
    })
  )
})
