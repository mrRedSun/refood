import { assert, describe, it } from "@effect/vitest"
import { McpTools } from "@refood/mcp-server"
import { ConfigProvider, Effect, Layer, Schema, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import { SecureRandom } from "effect/crypto"
import { HttpClient, HttpClientResponse } from "effect/http"
import { fakeTools, makeWorld } from "../../mcp-server/test/support/Fakes.ts"
import { toolkitOf } from "../src/AgentRuntime.ts"
import { ModelProviderLive, ModelProviderSettings } from "../src/index.ts"

const Sent = Schema.fromJsonString(
  Schema.Struct({
    tools: Schema.Array(
      Schema.Struct({
        function: Schema.Struct({ name: Schema.String, strict: Schema.Boolean, parameters: Schema.Unknown })
      })
    )
  })
)

const ObjectSchema = Schema.Struct({
  type: Schema.Literal("object"),
  properties: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  required: Schema.optionalKey(Schema.Array(Schema.String)),
  additionalProperties: Schema.optionalKey(Schema.Unknown)
})

/** What strict mode does not allow anywhere in a schema: a key that may be left out, and an open object. */
const faults = (schema: unknown, path: string): readonly string[] => {
  if (typeof schema !== "object" || schema === null) {
    return []
  }
  const inner = Object.entries(schema).flatMap(([key, value]) => faults(value, `${path}/${key}`))
  if (!Schema.is(ObjectSchema)(schema)) {
    return inner
  }
  const optional = Object.keys(schema.properties ?? {}).filter((key) => !(schema.required ?? []).includes(key))
  return [
    ...inner,
    ...optional.map((key) => `${path}: ${key} is optional`),
    ...(schema.additionalProperties === false ? [] : [`${path}: is open`])
  ]
}

/** The tools of one request, as the provider receives them. */
const sentTools = Effect.gen(function* () {
  const { definitions } = yield* McpTools
  let body = ""
  const Capture = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) => {
      body = request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""
      const answer = new Response("data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
      return Effect.succeed(HttpClientResponse.fromWeb(request, answer))
    })
  )
  const model = ModelProviderLive.pipe(
    Layer.provide(Layer.mergeAll(Capture, SecureRandom.layerWebCrypto)),
    Layer.provide(ModelProviderSettings.layer),
    Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ MODEL_API_KEY: "test-key" })))
  )
  yield* LanguageModel.streamText({
    prompt: "hello",
    toolkit: toolkitOf(definitions.filter((tool) => tool.offeredTo !== "outside")),
    disableToolCallResolution: true
  }).pipe(Stream.runDrain, Effect.provide(model), Effect.ignore)
  const sent = yield* Schema.decodeUnknownEffect(Sent)(body)
  return sent.tools.map((tool) => tool.function)
}).pipe(Effect.provide(fakeTools(makeWorld())))

describe("the chef's tools, as the provider gets them", () => {
  it.effect("are strict only where the schema keeps strict mode's rules", () =>
    Effect.gen(function* () {
      const tools = yield* sentTools
      const broken = tools.flatMap((tool) => (tool.strict ? faults(tool.parameters, tool.name) : []))
      assert.deepStrictEqual(broken, [])
    })
  )

  it.effect("leave strict mode only for a key that may be left out", () =>
    Effect.gen(function* () {
      const tools = yield* sentTools
      assert.deepStrictEqual(
        tools
          .filter((tool) => !tool.strict)
          .map((tool) => tool.name)
          .sort(),
        [
          "change_meal_prep",
          "create_meal_prep",
          "find_recipe_photos",
          "list_checkpoints",
          "list_recipes",
          "mark_meal_slot",
          "search_foodcom_reference",
          "search_recipes",
          "set_meal_slot",
          "silpo_compare_cart_with_plan",
          "silpo_search_products",
          "silpo_sync_cart",
          "suggest_recipe",
          "update_recipe"
        ]
      )
    })
  )
})
