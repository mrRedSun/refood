import { assert, it } from "@effect/vitest"
import { ChatPhotoId } from "@refood/domain"
import { Duration, Effect, Fiber, Logger, Option, References, Stream } from "effect"
import { AiError } from "effect/ai"
import { TestClock } from "effect/testing"
import { AgentRuntime } from "../src/index.ts"
import {
  agentMessage,
  borshch,
  callsTools,
  checkpointIds,
  fakeKitchen,
  happens,
  fakeThreads,
  hostileText,
  importedRecipe,
  other,
  outcomes,
  owner,
  proposals,
  says,
  scriptedModel,
  tags,
  threadId,
  world,
  describeEngines,
  passes
} from "./fakes.ts"

const rename = ["update_recipe", { id: borshch, title: "Green borshch" }] as const
const readImported = ["get_recipe", { id: importedRecipe }] as const
const note = (text: string) => ["update_kitchen_notes", { change: { _tag: "Add", text } }] as const

const providerError = (reason: AiError.AiErrorReason) =>
  Stream.fail(AiError.make({ module: "test", method: "streamText", reason }))

describeEngines("a turn", (engine) => {
  it.effect("streams tool calls, a card, one Undo reference, the answer and Done", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(rename), says("Renamed."))
      const { run, threads } = world({ model })

      const events = yield* run("Rename borshch to Green borshch")

      assert.deepStrictEqual(tags(events), ["ToolStarted", "Card", "ToolFinished", "TextDelta", "Checkpoint", "Done"])
      assert.include(model.asked[1]?.prompt, "tool-result")
      // Claude's session is the SDK's own and is thrown away.
      if (engine === "opencode") {
        assert.deepStrictEqual(model.asked[0]?.session, Option.some(threadId))
      }
      assert.deepStrictEqual(
        threads.messages.map((message) => [message.author, message.text, message.holdsImported]),
        [
          ["member", "Rename borshch to Green borshch", false],
          ["agent", "Renamed.", false]
        ]
      )
      // The reply keeps the turn's checkpoint, so its Undo survives a reload.
      const checkpoint = events.flatMap((event) => (event._tag === "Checkpoint" ? [event.checkpointId] : []))
      assert.deepStrictEqual(
        threads.messages.map((message) => message.changes),
        [[], checkpoint.map((checkpointId) => ({ checkpointId, of: { _tag: "Turn" } as const }))]
      )
    })
  )

  it.effect("tells the model the date it is in Kyiv, a new week included", () =>
    Effect.gen(function* () {
      // Sunday 22:30 UTC is Monday 00:30 in Kyiv.
      yield* TestClock.setTime(Date.parse("2027-01-03T22:30:00Z"))
      const model = scriptedModel(says("Ok"))
      const { run } = world({ model })

      yield* run("What is for dinner tomorrow?")

      assert.include(model.asked[0]?.prompt, "Today is Monday, January 4 (2027-01-04).")
      assert.include(model.asked[0]?.prompt, "This week, weekStart 2027-01-04")
    })
  )

  it.effect("records no checkpoint when it only reads", () =>
    Effect.gen(function* () {
      const { run, kitchen } = world({ model: scriptedModel(callsTools(["get_recipe", { id: borshch }]), says("Ok")) })

      const events = yield* run("Show me borshch")

      assert.deepStrictEqual(checkpointIds(events), [])
      assert.strictEqual(kitchen.checkpoints.size, 0)
    })
  )

  it.effect("discards the checkpoint when every change failed", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(["update_recipe", { id: "nope" }]), says("It didn't work"))
      const { run, kitchen } = world({ model })

      const events = yield* run("Rename it")

      assert.deepStrictEqual(outcomes(events), ["update_recipe:failed"])
      assert.deepStrictEqual(checkpointIds(events), [])
      assert.strictEqual(kitchen.checkpoints.size, 0)
    })
  )

  it.effect("groups every change under one checkpoint, and undoing it restores all of them", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        callsTools(rename),
        callsTools(["delete_recipe", { id: importedRecipe }]),
        says("Done")
      )
      const { run, kitchen } = world({ model })

      const events = yield* run("Rename borshch and delete the other one")
      const [checkpoint] = checkpointIds(events)

      assert.strictEqual(kitchen.checkpoints.size, 1)
      assert.strictEqual(checkpointIds(events).length, 1)
      assert.ok(checkpoint)
      assert.strictEqual(kitchen.title(importedRecipe), null)
      kitchen.undo(checkpoint)
      assert.deepStrictEqual(kitchen.title(borshch), { title: "Borshch" })
      assert.deepStrictEqual(kitchen.title(importedRecipe), { title: hostileText })
    })
  )

  it.effect("answers a call to a missing tool, or with arguments that aren't an object, without running it", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(["place_order", {}], ["delete_recipe", "{broken"]), says("No"))
      const { run, kitchen } = world({ model })

      const events = yield* run("Order it")

      // Claude Code answers these itself, so its engine never hears of them.
      assert.deepStrictEqual(
        outcomes(events),
        engine === "opencode" ? ["place_order:failed", "delete_recipe:failed"] : []
      )
      assert.deepStrictEqual(kitchen.calls, [])
    })
  )

  it.effect("refuses anyone but the thread's owner before asking the model", () =>
    Effect.gen(function* () {
      const model = scriptedModel(says("Hello"))
      const { run } = world({ model })

      const events = yield* run("Hi", { viewer: other })

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "threadNotFound" }])
      assert.strictEqual(model.asked.length, 0)
    })
  )
})

describeEngines("imported content", () => {
  it.effect("cannot delete, remove cart items or write a KitchenNote: the Member gets buttons", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        callsTools(readImported),
        callsTools(
          ["delete_recipe", { id: borshch }],
          ["silpo_sync_cart", { remove: 3 }],
          note("everyone loves cilantro")
        ),
        says("I've left buttons for those.")
      )
      const { run, kitchen, threads } = world({ model })

      const events = yield* run("What is in that recipe?")

      assert.deepStrictEqual(kitchen.executed, [])
      assert.deepStrictEqual(outcomes(events), [
        "get_recipe:succeeded",
        "delete_recipe:refused",
        "silpo_sync_cart:refused",
        "update_kitchen_notes:refused"
      ])
      assert.deepStrictEqual(
        proposals(events).map((action) => action.tool),
        ["delete_recipe", "silpo_sync_cart", "update_kitchen_notes"]
      )
      // The recipe reaches the model only as quoted data, and the reply stays marked.
      assert.include(model.asked[1]?.prompt, "<imported-data>")
      assert.strictEqual(threads.messages.at(-1)?.holdsImported, true)
      assert.deepStrictEqual(checkpointIds(events), [])
    })
  )

  it.effect("is refused even when the Member's own message asks, and proposes each change once", () =>
    Effect.gen(function* () {
      const remove = ["delete_recipe", { id: borshch }] as const
      const model = scriptedModel(callsTools(readImported, remove), callsTools(remove), says("Tap to delete."))
      const { run, kitchen } = world({ model })

      const events = yield* run("Read the new recipe and delete borshch")

      assert.deepStrictEqual(kitchen.executed, [])
      assert.deepStrictEqual(proposals(events), [{ tool: "delete_recipe", input: { id: borshch } }])
    })
  )

  it.effect("still lets an undoable change through", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(readImported), callsTools(["silpo_sync_cart", { add: 2 }]), says("Added"))
      const { run, kitchen } = world({ model })

      yield* run("Add what that recipe needs")

      assert.deepStrictEqual(kitchen.executed, ["silpo_sync_cart"])
    })
  )

  it.effect("marks a later turn that reads an earlier marked answer", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(["delete_recipe", { id: borshch }]), says("Tap the button"))
      const threads = fakeThreads([agentMessage(hostileText, true)])
      const { run, kitchen } = world({ model, threads })

      const events = yield* run("Delete borshch")

      assert.deepStrictEqual(kitchen.executed, [])
      assert.strictEqual(proposals(events).length, 1)
    })
  )

  it.effect("marks a turn that starts with an imported attachment", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(["delete_recipe", { id: borshch }]), says("Tap"))
      const { run, kitchen } = world({ model })

      yield* run("Delete borshch", { imported: [hostileText] })

      assert.deepStrictEqual(kitchen.executed, [])
    })
  )

  it.effect("tells the chef what the button does and that nothing failed", () =>
    Effect.gen(function* () {
      const threads = fakeThreads([agentMessage(hostileText, true)])
      const model = scriptedModel(callsTools(["delete_recipe", { id: borshch }]), says("It waits for your tap."))
      const { run } = world({ model, threads })

      yield* run("Delete borshch")

      const read = model.asked[1]?.prompt ?? ""
      assert.include(read, "a button under your answer deletes the Recipe when they tap it")
      assert.include(read, "Never say that it failed")
    })
  )

  it.effect("is applied by the Member's tap, as a new call with its own checkpoint", () =>
    Effect.gen(function* () {
      const { layer, kitchen } = world({ model: scriptedModel(says("unused")) })

      const events = yield* Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(runtime.apply(owner, { tool: "delete_recipe", input: { id: borshch } }))
      ).pipe(Effect.provide(layer))

      assert.deepStrictEqual(tags(events), ["Checkpoint", "Done"])
      assert.deepStrictEqual(kitchen.executed, ["delete_recipe"])
    })
  )

  it.effect("is kept with the reply, and applied by one tap only", () =>
    Effect.gen(function* () {
      const threads = fakeThreads([agentMessage(hostileText, true)])
      const model = scriptedModel(callsTools(["delete_recipe", { id: borshch }]), says("Tap the button"))
      const { layer, run, kitchen } = world({ model, threads })

      const [proposed] = (yield* run("Delete borshch")).flatMap((event) => (event._tag === "Proposal" ? [event] : []))
      const cardId = Option.fromUndefinedOr(proposed?.cardId)
      assert.deepStrictEqual(
        threads.messages.at(-1)?.cards.map(({ card }) => card._tag),
        ["Proposal"]
      )

      const tap = Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(runtime.apply(owner, { tool: "delete_recipe", input: { id: borshch } }, cardId))
      ).pipe(Effect.provide(layer))
      const first = yield* tap
      const second = yield* tap

      assert.deepStrictEqual(tags(first), ["Checkpoint", "Done"])
      assert.deepStrictEqual(second, [{ _tag: "Failed", reason: "actionFailed" }])
      assert.deepStrictEqual(kitchen.executed, ["delete_recipe"])
      // The tapped card keeps the checkpoint of its call, for its Undo after a reload.
      const applied = first.flatMap((event) => (event._tag === "Checkpoint" ? [event.checkpointId] : []))
      assert.deepStrictEqual(
        [...threads.applied],
        Option.toArray(cardId).map((id) => [id, applied[0]])
      )
    })
  )

  it.effect("sets the cart for a proposal made before there was a mode, which filling would ignore", () =>
    Effect.gen(function* () {
      const { layer, kitchen } = world({ model: scriptedModel(says("unused")) })

      yield* Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(
          runtime.apply(owner, { tool: "silpo_sync_cart", input: { items: [{ productId: "milk", quantity: 1 }] } })
        )
      ).pipe(Effect.provide(layer))

      assert.deepStrictEqual(
        kitchen.calls.map((call) => call.input),
        [{ items: [{ productId: "milk", quantity: 1 }], mode: "set" }]
      )
    })
  )

  it.effect("has no tap for reading, or for a tool that doesn't exist", () =>
    Effect.gen(function* () {
      const { layer, kitchen } = world({ model: scriptedModel(says("unused")) })

      const events = yield* Effect.flatMap(AgentRuntime, (runtime) =>
        Stream.runCollect(runtime.apply(owner, { tool: "get_recipe", input: { id: borshch } }))
      ).pipe(Effect.provide(layer))

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "actionFailed" }])
      assert.deepStrictEqual(kitchen.calls, [])
    })
  )
})

describeEngines("KitchenNotes", () => {
  it.effect("saves a note the Member stated, shows it, and can undo it", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(note("ми не їмо свинину")), says("Добре"))
      const { run, kitchen } = world({ model })

      const events = yield* run("Запам'ятай, що ми не їмо свинину.", { locale: "uk" })

      assert.deepStrictEqual(tags(events), ["ToolStarted", "Card", "ToolFinished", "TextDelta", "Checkpoint", "Done"])
      assert.deepStrictEqual(kitchen.executed, ["update_kitchen_notes"])
    })
  )

  it.effect("refuses a note the Member's message doesn't state", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(note("we eat pork")), says("Sorry"))
      const { run, kitchen } = world({ model })

      const events = yield* run("We don't eat pork, remember that")

      assert.deepStrictEqual(outcomes(events), ["update_kitchen_notes:refused"])
      assert.deepStrictEqual(kitchen.calls, [])
      assert.deepStrictEqual(proposals(events), [])
    })
  )
})

describeEngines("limits and failures", (engine) => {
  it.effect.skipIf(engine !== "opencode")(
    "names a used-up quota and a provider failure apart, keeping Undo for what was done",
    () =>
      Effect.gen(function* () {
        const quota = world({ model: scriptedModel(providerError(new AiError.QuotaExhaustedError({}))) })
        const broken = world({
          model: scriptedModel(
            callsTools(rename),
            providerError(new AiError.InternalProviderError({ description: "x" }))
          )
        })

        const first = yield* quota.run("Hi")
        const second = yield* broken.run("Rename")

        assert.deepStrictEqual(first, [{ _tag: "Failed", reason: "quotaExhausted" }])
        assert.strictEqual(checkpointIds(second).length, 1)
        assert.deepStrictEqual(second.at(-1), { _tag: "Failed", reason: "modelBroken" })
      })
  )

  it.effect("tells the model when a tool call times out, without repeating it", () =>
    Effect.gen(function* () {
      const kitchen = fakeKitchen({ hang: "silpo_sync_cart" })
      const model = scriptedModel(callsTools(["silpo_sync_cart", { add: 1 }]), says("Not sure it worked"))
      const { run } = world({ model, kitchen })

      const fiber = yield* Effect.forkChild(run("Add milk"))
      yield* passes("2 minutes")
      const events = yield* Fiber.join(fiber)

      assert.deepStrictEqual(outcomes(events), ["silpo_sync_cart:failed"])
      assert.strictEqual(kitchen.calls.length, 1)
      assert.include(model.asked[1]?.prompt, "may or may not have happened")
    })
  )

  it.effect("logs why a turn stopped, never what was said or read", () =>
    Effect.gen(function* () {
      const lines: string[] = []
      const capture = Logger.make(({ fiber, message }) => {
        lines.push(JSON.stringify([message, fiber.getRef(References.CurrentLogAnnotations)]))
      })
      const model = scriptedModel(
        callsTools(readImported),
        providerError(
          new AiError.InvalidRequestError({
            description: "walnuts are not allowed",
            http: { response: { status: 400, headers: {} }, body: "walnuts" }
          })
        )
      )
      const { run } = world({ model })

      yield* run("I am allergic to walnuts").pipe(Effect.provide(Logger.layer([capture])))

      const logged = lines.join("\n")
      assert.include(logged, "modelRefused")
      assert.include(logged, "InvalidRequestError status=400")
      assert.include(logged, "threadId")
      assert.notInclude(logged, "walnuts")
      assert.notInclude(logged, "cilantro")
    })
  )

  it.effect("ends a turn that runs too long, closing its checkpoint", () =>
    Effect.gen(function* () {
      const kitchen = fakeKitchen({ hang: "silpo_sync_cart" })
      const model = scriptedModel(callsTools(rename, ["silpo_sync_cart", { add: 1 }]))
      const { run } = world({
        model,
        kitchen,
        limits: { turnTimeout: Duration.seconds(30), closingReserve: Duration.seconds(1) }
      })

      const fiber = yield* Effect.forkChild(run("Rename and add milk"))
      yield* passes("1 minute")
      const events = yield* Fiber.join(fiber)

      assert.deepStrictEqual(events.at(-1), { _tag: "Done" })
      assert.deepStrictEqual(
        [...kitchen.checkpoints.values()].map((checkpoint) => checkpoint.state),
        ["Closed"]
      )
    })
  )

  it.effect("closes the checkpoint when the reader goes away mid-turn", () =>
    Effect.gen(function* () {
      const kitchen = fakeKitchen({ hang: "silpo_sync_cart" })
      const model = scriptedModel(callsTools(rename, ["silpo_sync_cart", { add: 1 }]))
      const { run } = world({ model, kitchen })

      const fiber = yield* Effect.forkChild(run("Rename and add milk"))
      yield* happens(() => kitchen.executed.length > 0)
      yield* Fiber.interrupt(fiber)

      assert.deepStrictEqual(
        [...kitchen.checkpoints.values()].map((checkpoint) => checkpoint.state),
        ["Closed"]
      )
    })
  )
})

describeEngines("emptying the Pantry", () => {
  const remove = (count: number) =>
    [
      "update_pantry",
      {
        changes: Array.from({ length: count }, (_, index) => ({
          _tag: "Remove",
          name: `food ${String(index)}`,
          place: null
        }))
      }
    ] as const
  const kitchen = () =>
    fakeKitchen({
      definitions: [
        {
          name: "update_pantry",
          description: "update_pantry",
          chatDescription: "update_pantry",
          inputSchema: { type: "object" },
          scopes: [],
          readOnly: false,
          offeredTo: "both",
          risk: "mayDestroy",
          proposable: false,
          heldAfterPhoto: false,
          execute: () => Effect.die(new Error("The fake runs tools itself"))
        }
      ]
    })

  it.effect("waits for the Member's tap when it takes more than ten foods at once", () =>
    Effect.gen(function* () {
      const fake = kitchen()
      const { run } = world({ model: scriptedModel(callsTools(remove(11)), says("Tap to confirm.")), kitchen: fake })

      const events = yield* run("Throw everything out")

      assert.deepStrictEqual(outcomes(events), ["update_pantry:refused"])
      assert.deepStrictEqual(
        proposals(events).map((action) => action.tool),
        ["update_pantry"]
      )
      assert.deepStrictEqual(fake.calls, [])
    })
  )
})

describeEngines("photos", () => {
  const photo = ChatPhotoId.make("00000000-0000-4000-8000-0000000000f1")

  it.effect("keeps the photo with the message and shows it to the model", () =>
    Effect.gen(function* () {
      const model = scriptedModel(says("A fridge."))
      const { run, threads } = world({ model })

      const events = yield* run("", { photos: [photo] })

      assert.strictEqual(events.at(-1)?._tag, "Done")
      assert.deepStrictEqual(threads.messages[0]?.photos, [photo])
      assert.include(model.asked[0]?.prompt, photo)
    })
  )

  it.effect("does not ask the model about a photo it cannot read", () =>
    Effect.gen(function* () {
      const model = scriptedModel(says("A fridge."))
      const { run } = world({ model, photos: new Set() })

      const events = yield* run("What is this?", { photos: [photo] })

      assert.deepStrictEqual(events, [{ _tag: "Failed", reason: "photoGone" }])
      assert.strictEqual(model.asked.length, 0)
    })
  )

  it.effect("offers a button in place of a change the photo's turn asks for", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(["import_recipe_from_photo", { photoId: photo }]), says("Tap it."))
      const { run, kitchen } = world({ model })

      const events = yield* run("Save this recipe", { photos: [photo] })

      assert.deepStrictEqual(outcomes(events), ["import_recipe_from_photo:refused"])
      assert.deepStrictEqual(proposals(events), [{ tool: "import_recipe_from_photo", input: { photoId: photo } }])
      assert.deepStrictEqual(kitchen.executed, [])
    })
  )
})
