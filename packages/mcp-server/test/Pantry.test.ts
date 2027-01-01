import { assert, describe, it } from "@effect/vitest"
import type { McpScope } from "@refood/domain"
import { Effect, Schema } from "effect"
import { McpTools, pantryTools, type ToolResult } from "../src/index.ts"
import { fakeTools, home, makeWorld, neighbour, type World } from "./support/Fakes.ts"

const Refused = Schema.Struct({ error: Schema.String, message: Schema.String })
const refusalOf = (result: ToolResult) => Schema.decodeUnknownSync(Refused)(result.content)

const read: readonly McpScope[] = ["plan:read"]
const write: readonly McpScope[] = ["plan:write"]

const inTools = <A, E>(world: World, effect: Effect.Effect<A, E, McpTools>) =>
  effect.pipe(Effect.provide(fakeTools(world)))

const shopping = {
  changes: [
    { _tag: "Add", name: "eggs", amount: { quantity: 10, unit: "piece" }, place: "fridge", level: null },
    { _tag: "Add", name: "chicken", amount: { quantity: 1, unit: "kg" }, place: "freezer", level: null },
    { _tag: "Add", name: "salt", amount: null, level: null, place: null }
  ]
}

const kept = (world: World, member = home) =>
  (world.pantries.get(member.householdId)?.items() ?? []).map((item) => item.name)

describe("the Pantry tools", () => {
  it.effect("records several foods in one call, with one card of all of them", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        const result = yield* tools.call(home, write, "update_pantry", shopping)
        assert.isFalse(result.isError, JSON.stringify(result.content))
        assert.deepStrictEqual(
          result.cards.map((card) =>
            card._tag === "Pantry" && card.shows._tag === "Changes" ? card.shows.changes.length : 0
          ),
          [3]
        )
        assert.deepStrictEqual(kept(world), ["eggs", "chicken", "salt"])
        assert.strictEqual(world.checkpoints.size, 1)

        const listed = yield* tools.call(home, read, "get_pantry", {})
        assert.deepStrictEqual(listed.content, {
          fridge: [{ name: "eggs", has: "10 piece" }],
          freezer: [{ name: "chicken", has: "1000 g" }],
          pantry: [],
          spices: [{ name: "salt", has: "onHand" }]
        })
        // Another Household sees none of it.
        const theirs = yield* tools.call(neighbour, read, "get_pantry", {})
        assert.notInclude(JSON.stringify(theirs.content), "eggs")
      })
    )
  })

  it.effect("are refused without plan:read and plan:write", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        const unread = yield* tools.call(home, write, "get_pantry", {})
        assert.strictEqual(refusalOf(unread).error, "MissingScope")
        const unwritten = yield* tools.call(home, read, "update_pantry", shopping)
        assert.strictEqual(refusalOf(unwritten).error, "MissingScope")
        assert.deepStrictEqual(kept(world), [])
      })
    )
  })

  it.effect("changes nothing when one change names a food that is not there, and says which is", () => {
    const world = makeWorld()
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.call(home, write, "update_pantry", {
          changes: [{ _tag: "Add", name: "oat milk", amount: null, level: null, place: null }]
        })
        const refused = yield* tools.call(home, write, "update_pantry", {
          changes: [
            { _tag: "Add", name: "bread", amount: null, level: null, place: null },
            { _tag: "Use", name: "milk", used: "all", place: null }
          ]
        })
        assert.strictEqual(refusalOf(refused).error, "PantryNameNotFound")
        assert.include(refusalOf(refused).message, '"oat milk"')
        assert.deepStrictEqual(kept(world), ["oat milk"])
      })
    )
  })

  it.effect("needs refood:destructive, or an unmarked turn, to empty more than ten foods at once", () => {
    const world = makeWorld()
    const names = Array.from({ length: 11 }, (_, index) => `food ${String(index)}`)
    const clear = { changes: names.map((name) => ({ _tag: "Remove", name, place: null })) }
    return inTools(
      world,
      Effect.gen(function* () {
        const tools = yield* McpTools
        yield* tools.call(home, write, "update_pantry", {
          changes: names.map((name) => ({ _tag: "Add", name, amount: null, level: null, place: null }))
        })
        assert.strictEqual(refusalOf(yield* tools.call(home, write, "update_pantry", clear)).error, "MissingScope")
        const marked = yield* tools.turn(home, (session) =>
          Effect.andThen(session.markUntrusted, session.call("update_pantry", clear))
        )
        assert.strictEqual(refusalOf(marked).error, "TaintedTurnToolRefused")
        assert.strictEqual(kept(world).length, 11)
        const allowed = yield* tools.call(home, [...write, "refood:destructive"], "update_pantry", clear)
        assert.isFalse(allowed.isError)
        assert.deepStrictEqual(kept(world), [])
      })
    )
  })
})

const ObjectSchema = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.Record(Schema.String, Schema.Unknown),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
  additionalProperties: Schema.optionalKey(Schema.Unknown)
})

/** Every object a JSON schema describes, however deep. */
const objectsIn = (schema: unknown): readonly (typeof ObjectSchema.Type)[] => {
  if (typeof schema !== "object" || schema === null) {
    return []
  }
  const inner = Object.values(schema).flatMap(objectsIn)
  return Schema.is(ObjectSchema)(schema) ? [schema, ...inner] : inner
}

describe("the input of update_pantry", () => {
  const update = pantryTools.find((tool) => tool.name === "update_pantry")

  // A strict model tool takes no optional key and no object that admits one of the model's own.
  it("has no optional key anywhere and admits no other", () => {
    const objects = objectsIn(update?.inputSchema)
    assert.isAtLeast(objects.length, 6)
    for (const object of objects) {
      assert.deepStrictEqual(object.required, Object.keys(object.properties))
      assert.isFalse(object.additionalProperties, JSON.stringify(object))
    }
  })

  it.effect("is refused with every wrong field and one correct call", () =>
    inTools(
      makeWorld(),
      Effect.gen(function* () {
        const tools = yield* McpTools
        const refused = yield* tools.call(home, write, "update_pantry", {
          changes: [{ _tag: "Add", name: "eggs", "amount ": null, level: null, place: "fridge" }]
        })
        const { error, message } = refusalOf(refused)
        assert.strictEqual(error, "InvalidToolInput")
        assert.include(message, '["changes"][0]["amount "]')
        assert.include(message, 'Missing key\n  at ["changes"][0]["amount"]')
        const [, example = ""] = message.split("A correct call: ")
        const again = yield* tools.call(home, write, "update_pantry", JSON.parse(example))
        assert.isFalse(again.isError, JSON.stringify(again.content))
      })
    )
  )
})
