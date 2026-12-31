import { assert, describe, it } from "@effect/vitest"
import type { McpScope } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { McpTools, type ToolResult } from "../src/index.ts"
import { fakeTools, home, makeWorld, milk, neighbour, soup, type World } from "./support/Fakes.ts"

const Refused = Schema.Struct({ error: Schema.String })
const errorOf = (result: ToolResult) =>
  result.isError ? Schema.decodeUnknownSync(Refused)(result.content).error : "none"

const idOf = (world: World) => Option.getOrThrow(Option.fromNullishOr([...world.recipes.keys()][0]))
const content = { ...soup, servings: 4 }
const everyScope: readonly McpScope[] = [
  "recipes:read",
  "recipes:write",
  "kitchen-notes:write",
  "household:read",
  "plan:write",
  "import",
  "silpo:cart",
  "refood:destructive"
]

const note = { change: { _tag: "Add", text: "Без кропу" } }

const inTools = <A, E>(world: World, effect: Effect.Effect<A, E, McpTools>) =>
  effect.pipe(Effect.provide(fakeTools(world)))

describe("the agent's turn", () => {
  it.effect("shares one checkpoint across writes and closes it", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.turn(home, (session) =>
          Effect.gen(function* () {
            yield* session.call("create_recipe", { content })
            yield* session.call("create_recipe", { content })
          })
        )
        assert.deepStrictEqual(
          [...world.checkpoints.values()].map((row) => row.closed),
          [true]
        )
      })
    )
  })

  it.effect("records no checkpoint when nothing changes, and closes one when the turn fails", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.turn(home, (session) => session.call("list_recipes", {}))
        assert.strictEqual(world.checkpoints.size, 0)
        yield* tools
          .turn(home, (session) =>
            Effect.andThen(session.call("create_recipe", { content }), Effect.fail("the turn broke"))
          )
          .pipe(Effect.flip)
        assert.deepStrictEqual(
          [...world.checkpoints.values()].map((row) => row.closed),
          [true]
        )
      })
    )
  })

  it.effect("names the checkpoint to undo only once something in it changed", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.turn(home, (session) =>
          Effect.gen(function* () {
            yield* session.call("list_recipes", {})
            assert.ok(Option.isNone(yield* session.recorded))
            yield* session.call("create_recipe", { content })
            assert.deepStrictEqual(Option.getOrNull(yield* session.recorded), [...world.checkpoints.keys()][0])
          })
        )
      })
    )
  })

  it.effect("refuses delete_recipe and KitchenNote writes after reading a Recipe", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.turn(home, (session) =>
          Effect.gen(function* () {
            yield* session.call("create_recipe", { content })
            const id = idOf(world)
            const read = yield* session.call("get_recipe", { id })
            assert.isTrue(read.untrusted)
            assert.include(JSON.stringify(read.content), "UNTRUSTED_CONTENT")
            assert.strictEqual(
              errorOf(yield* session.call("delete_recipe", { id, version: 0 })),
              "TaintedTurnToolRefused"
            )
            assert.strictEqual(errorOf(yield* session.call("update_kitchen_notes", note)), "TaintedTurnToolRefused")
          })
        )
        assert.strictEqual(world.recipes.size, 1)
        assert.deepStrictEqual(world.notes, [])
        // A new turn that has read nothing outside may write the note.
        yield* tools.turn(home, (session) => session.call("update_kitchen_notes", note))
        assert.deepStrictEqual(world.notes, ["Без кропу"])
      })
    )
  })

  it.effect("starts marked when the prompt already held imported content", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        const result = yield* tools.turn(home, (session) =>
          Effect.andThen(session.markUntrusted, session.call("update_kitchen_notes", note))
        )
        assert.strictEqual(errorOf(result), "TaintedTurnToolRefused")
      })
    )
  })
})

describe("an outside client's call", () => {
  it.effect("is a checkpoint of its own", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.call(home, everyScope, "create_recipe", { content })
        yield* tools.call(home, everyScope, "create_recipe", { content })
        assert.deepStrictEqual(
          [...world.checkpoints.values()].map((row) => row.closed),
          [true, true]
        )
      })
    )
  })

  it.effect("is refused without the scope, and cannot reach another Household", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.call(home, everyScope, "create_recipe", { content })
        const id = idOf(world)
        const call = (scopes: readonly McpScope[], name: string, input: unknown) =>
          Effect.map(tools.call(home, scopes, name, input), errorOf)
        assert.strictEqual(yield* call(["recipes:read"], "create_recipe", { content }), "MissingScope")
        assert.strictEqual(yield* call(["recipes:write"], "delete_recipe", { id, version: 0 }), "MissingScope")
        assert.strictEqual(yield* call(["recipes:write"], "update_kitchen_notes", note), "MissingScope")
        for (const [name, input] of [
          ["get_recipe", { id }],
          ["delete_recipe", { id, version: 0 }]
        ] as const) {
          assert.strictEqual(errorOf(yield* tools.call(neighbour, everyScope, name, input)), "NotFound")
        }
        assert.strictEqual(world.recipes.size, 1)
        assert.strictEqual(yield* call(everyScope, "get_recipe", { id, householdId: "x" }), "InvalidToolInput")
        assert.strictEqual(yield* call(everyScope, "silpo_checkout", {}), "UnknownTool")
        assert.strictEqual(yield* call(everyScope, "search_foodcom_reference", { query: "x" }), "CatalogueUnavailable")
      })
    )
  })

  it.effect("cannot change or revert the cart without silpo:cart, and records what it does change", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        const items = (quantity: number) => ({ items: [{ productId: milk, quantity }] })
        const without = everyScope.filter((scope) => scope !== "silpo:cart")
        assert.strictEqual(errorOf(yield* tools.call(home, without, "silpo_sync_cart", items(2))), "MissingScope")
        assert.strictEqual(world.cart.size, 0)

        yield* tools.call(home, everyScope, "silpo_sync_cart", items(2))
        const [id, recorded] = Option.getOrThrow(Option.fromNullishOr([...world.checkpoints][0]))
        assert.deepStrictEqual(Option.getOrThrow(recorded.cart).diff, [{ productId: milk, from: 0, to: 2 }])

        const lowering = yield* tools.call(home, ["silpo:cart"], "silpo_sync_cart", items(1))
        assert.strictEqual(errorOf(lowering), "MissingScope")
        const revert = yield* tools.call(home, without, "revert_checkpoint", { checkpointId: id })
        assert.strictEqual(errorOf(revert), "MissingScope")
        assert.strictEqual(world.cart.get(milk), 2)

        yield* tools.call(home, everyScope, "revert_checkpoint", { checkpointId: id })
        assert.strictEqual(world.cart.get(milk), 0)
      })
    )
  })

  it.effect("gets an ImportJob handle without waiting for a video", () =>
    inTools(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const started = yield* tools.call(home, everyScope, "import_recipe_from_url", { url: "https://youtu.be/a" })
        const { jobId } = Schema.decodeUnknownSync(Schema.Struct({ jobId: Schema.String }))(started.content)
        const status = yield* tools.call(home, everyScope, "get_import_job", { jobId })
        assert.isTrue(status.untrusted)
        const other = yield* tools.call(neighbour, everyScope, "get_import_job", { jobId })
        assert.strictEqual(errorOf(other), "NotFound")
      })
    )
  )
})
