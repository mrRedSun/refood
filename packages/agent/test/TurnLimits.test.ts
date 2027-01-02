import { assert, it } from "@effect/vitest"
import type { AgentEvent } from "@refood/domain"
import { McpTools, type ToolDefinition, type ToolResult } from "@refood/mcp-server"
import { Duration, Effect, Fiber, Layer, Stream } from "effect"
import { AiError } from "effect/ai"
import {
  borshch,
  callsTools,
  checkpointIds,
  fakeKitchen,
  fakeThreads,
  says,
  type Script,
  scriptedModel,
  tags,
  world,
  describeEngines,
  finishes,
  happens,
  passes
} from "./fakes.ts"
import { omelette, suggest } from "./support/recipes.ts"

const rename = ["update_recipe", { id: borshch, title: "Green borshch" }] as const
const look = ["get_recipe", { id: borshch }] as const
const repliedText = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event._tag === "TextDelta" ? [event.text] : [])).join("")
const goOn = /continue/u

/** What every turn that reached a limit ends with, whatever the limit. */
const assertClosed = (events: readonly AgentEvent[], words: RegExp = goOn) => {
  assert.strictEqual(events.at(-1)?._tag, "Done")
  assert.notInclude(tags(events), "Failed")
  assert.match(repliedText(events), words)
}

describeEngines("a turn at a limit", (engine) => {
  /** The last step is asked for without tools, or, of Claude, said in words after the last results. */
  const assertAskedLast = (asked: ReturnType<typeof scriptedModel>["asked"][number] | undefined) => {
    if (engine === "opencode") {
      assert.strictEqual(asked?.toolChoice, "none")
    }
    assert.include(asked?.prompt, "last step")
  }

  it.effect("takes its last step without tools, and says what was done", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(rename), callsTools(rename), says("Renamed. Say continue for the rest."))
      const { run } = world({ model, limits: { maxSteps: 3 } })

      const events = yield* run("Loop")

      assert.strictEqual(model.asked.length, 3)
      assert.notInclude(model.asked[1]?.prompt, "last step")
      assertAskedLast(model.asked[2])
      assert.include(repliedText(events), "Renamed. Say continue for the rest.")
      assert.deepStrictEqual(tags(events).slice(-2), ["Checkpoint", "Done"])
    })
  )

  it.effect("writes the words itself when the last step gives none", () =>
    Effect.gen(function* () {
      const threads = fakeThreads()
      const { run, kitchen } = world({ model: scriptedModel(callsTools(rename)), limits: { maxSteps: 3 }, threads })

      const events = yield* run("Loop")

      assertClosed(events, /stays.*undo.*continue/isu)
      assert.strictEqual(kitchen.executed.length, 2)
      // Kept as a finished answer, so "continue" reads it as one.
      assert.match(threads.messages.at(-1)?.text ?? "", /continue”[^…]*$/u)
    })
  )

  it.effect("runs none of a model call's tools once they would pass the tool call limit", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(rename, rename), says("Nothing yet. Say continue."))
      const { run, kitchen } = world({ model, limits: { maxToolCalls: 1 } })

      const events = yield* run("Rename twice")

      assert.deepStrictEqual(kitchen.calls, [])
      assert.deepStrictEqual(tags(events), ["TextDelta", "Done"])
      assert.include(model.asked[1]?.prompt, "Not run")
    })
  )

  it.effect("closes when the token budget has room for one more step only", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(rename))
      const { run } = world({ model, limits: { maxTokens: 20 } })

      const events = yield* run("Loop")

      assert.strictEqual(model.asked.length, 2)
      assertAskedLast(model.asked[1])
      assertClosed(events)
    })
  )

  it.effect("closes while there is still time for it", () =>
    Effect.gen(function* () {
      const slow: Script = Stream.unwrap(Effect.as(Effect.sleep("20 seconds"), callsTools(look)))
      const model = scriptedModel(slow, says("Out of time. Say continue."))
      const { run } = world({
        model,
        limits: {
          turnTimeout: Duration.seconds(60),
          closingReserve: Duration.seconds(45),
          unshownTimeout: Duration.seconds(40)
        }
      })

      const turn = yield* Effect.forkChild(run("Think long"))
      yield* passes("25 seconds")
      const events = yield* Fiber.join(turn)

      assertAskedLast(model.asked[1])
      assertClosed(events)
    })
  )

  it.effect("ends with words when the time runs out in the middle of a step", () =>
    Effect.gen(function* () {
      const kitchen = fakeKitchen({ hang: "get_recipe" })
      const { run } = world({
        model: scriptedModel(callsTools(rename), callsTools(look)),
        kitchen,
        limits: { turnTimeout: Duration.seconds(30), closingReserve: Duration.seconds(5) }
      })

      const turn = yield* Effect.forkChild(run("Loop"))
      yield* passes("40 seconds")
      const events = yield* Fiber.join(turn)

      assertClosed(events, /stays/u)
      assert.strictEqual(checkpointIds(events).length, 1)
    })
  )

  it.effect("adds nothing to a finished answer that the time limit finds still waiting for a photo", () =>
    Effect.gen(function* () {
      const { run } = world({
        model: scriptedModel(callsTools(suggest(omelette)), says("Here it is.")),
        photoDelay: Duration.minutes(1),
        limits: { turnTimeout: Duration.seconds(10), closingReserve: Duration.seconds(5) }
      })

      const turn = yield* Effect.forkChild(run("Dinner"))
      yield* passes("2 minutes")
      const events = yield* Fiber.join(turn)

      assert.strictEqual(repliedText(events), "Here it is.")
      assert.strictEqual(events.at(-1)?._tag, "Done")
    })
  )

  it.effect("ends with words when the last step fails", () =>
    Effect.gen(function* () {
      const broken: Script = Stream.fail(
        AiError.make({ module: "test", method: "streamText", reason: new AiError.QuotaExhaustedError({}) })
      )
      const { run } = world({ model: scriptedModel(callsTools(rename), broken), limits: { maxSteps: 2 } })

      const events = yield* run("Loop")

      assertClosed(events)
    })
  )

  it.effect("speaks the app's language", () =>
    Effect.gen(function* () {
      const { run } = world({ model: scriptedModel(callsTools(rename)), limits: { maxSteps: 2 } })

      const events = yield* run("Перейменуй", { locale: "uk" })

      assertClosed(events, /продовжуй/u)
    })
  )
})

// ---------------------------------------------------------------------------
// Calls of one step
// ---------------------------------------------------------------------------

const define = (name: string, readOnly: boolean): ToolDefinition => ({
  name,
  description: name,
  chatDescription: name,
  inputSchema: { type: "object" },
  scopes: [],
  readOnly,
  offeredTo: "both",
  risk: "none",
  proposable: false,
  heldAfterPhoto: false,
  execute: () => Effect.die(new Error("The fake runs tools itself"))
})

/** Tools whose calls take as many seconds as they are asked to, and log when they start and end. */
const timed = () => {
  const log: string[] = []
  const running = { now: 0, most: 0 }
  const call = (_name: string, input: unknown): Effect.Effect<ToolResult> => {
    const { id, seconds } = Object.assign({ id: "", seconds: 0 }, input)
    return Effect.gen(function* () {
      log.push(`start ${id}`)
      running.now += 1
      running.most = Math.max(running.most, running.now)
      yield* Effect.sleep(Duration.seconds(seconds))
      running.now -= 1
      log.push(`end ${id}`)
      return { isError: false, content: { answered: id }, untrusted: false, cards: [] }
    })
  }
  const layer = Layer.succeed(
    McpTools,
    McpTools.of({
      definitions: [define("read", true), define("write", false)],
      turn: (_member, use) =>
        use({ call, markUntrusted: Effect.void, markPhotos: () => Effect.void, recorded: Effect.succeedNone }),
      call: () => Effect.die(new Error("Outside clients don't go through the agent"))
    })
  )
  return { layer, log, running }
}

const read = (id: string, seconds: number) => ["read", { id, seconds }] as const
const write = (id: string, seconds: number) => ["write", { id, seconds }] as const

describeEngines("the calls of one step", () => {
  it.effect("read at the same time, a few at once, and answer in the order asked", () =>
    Effect.gen(function* () {
      const tools = timed()
      const model = scriptedModel(
        callsTools(read("a", 5), read("b", 1), read("c", 1), read("d", 1), read("e", 1)),
        says("Read.")
      )
      const { run } = world({ model, mcp: tools.layer })

      const turn = yield* Effect.forkChild(run("Read all"))
      // All four are on their way before any of them can end, however slowly the engine starts them.
      yield* happens(() => tools.running.now === 4)
      const events = yield* finishes(turn)

      assert.strictEqual(tools.running.most, 4)
      assert.deepStrictEqual(tools.log.slice(0, 5), ["start a", "start b", "start c", "start d", "end b"])
      const answers = [...(model.asked[1]?.prompt ?? "").matchAll(/answered\\*":\\*"(\w)/gu)]
      assert.deepStrictEqual(
        answers.map(([, id]) => id),
        ["a", "b", "c", "d", "e"]
      )
      assert.strictEqual(tags(events).filter((tag) => tag === "ToolFinished").length, 5)
    })
  )

  it.effect("change things one at a time, each after what was asked before it", () =>
    Effect.gen(function* () {
      const tools = timed()
      const model = scriptedModel(
        callsTools(read("a", 3), read("b", 1), write("c", 2), write("d", 1), read("e", 1)),
        says("Done.")
      )
      const { run } = world({ model, mcp: tools.layer })

      const turn = yield* Effect.forkChild(run("Change"))
      yield* finishes(turn)

      assert.deepStrictEqual(tools.log, [
        "start a",
        "start b",
        "end b",
        "end a",
        "start c",
        "end c",
        "start d",
        "end d",
        "start e",
        "end e"
      ])
    })
  )
})
