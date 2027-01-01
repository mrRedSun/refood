import { assert, describe, it } from "@effect/vitest"
import { ConfigProvider, Effect, FileSystem, Layer, Option, PlatformError, Redacted } from "effect"
import { ChefEngineSettings } from "../src/index.ts"

// How a server's environment chooses the engine and finds the key. Every value here is made up.

const secrets = FileSystem.layerNoop({
  readFileString: (path) =>
    path === "/run/secrets/claude"
      ? Effect.succeed("key-from-a-file\n")
      : Effect.fail(PlatformError.systemError({ _tag: "NotFound", module: "FileSystem", method: "readFileString" }))
})

const settings = (env: Record<string, string>) =>
  Effect.gen(function* () {
    return yield* ChefEngineSettings
  }).pipe(
    Effect.provide(ChefEngineSettings.layer.pipe(Layer.provide(secrets))),
    Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnv({ env }))
  )

const claude = (env: Record<string, string>) =>
  Effect.gen(function* () {
    const choice = yield* settings({ REFOOD_CHEF_ENGINE: "claude-agent-sdk", ...env })
    assert(choice._tag === "Claude")
    return choice
  })

const keyOf = (choice: { readonly apiKey: Option.Option<Redacted.Redacted> }) =>
  Option.map(choice.apiKey, Redacted.value)

describe("the chef's engine settings", () => {
  it.effect("keeps refood's own engine unless Claude is chosen", () =>
    Effect.gen(function* () {
      // A key alone changes nothing.
      assert.deepStrictEqual(yield* settings({ REFOOD_CLAUDE_API_KEY: "made-up" }), { _tag: "OpenCode" })
      assert.deepStrictEqual(yield* settings({ REFOOD_CHEF_ENGINE: "opencode" }), { _tag: "OpenCode" })
    })
  )

  it.effect("asks Anthropic with a medium effort by default", () =>
    Effect.gen(function* () {
      const choice = yield* claude({ REFOOD_CLAUDE_API_KEY: " made-up \n" })

      assert.deepStrictEqual(keyOf(choice), Option.some("made-up"))
      assert.deepStrictEqual(choice.baseUrl, Option.none())
      assert.strictEqual(choice.model, "claude-sonnet-5-6")
      assert.strictEqual(choice.effort, "medium")
    })
  )

  it.effect("takes a gateway, a model and an effort", () =>
    Effect.gen(function* () {
      const choice = yield* claude({
        REFOOD_CLAUDE_BASE_URL: "https://gateway.example.test/",
        REFOOD_CLAUDE_MODEL: "another-model",
        REFOOD_CLAUDE_EFFORT: "high"
      })

      assert.deepStrictEqual(choice.baseUrl, Option.some("https://gateway.example.test"))
      assert.strictEqual(choice.model, "another-model")
      assert.strictEqual(choice.effort, "high")
    })
  )

  it.effect("reads the key from a secret file, after the variable", () =>
    Effect.gen(function* () {
      const file = { REFOOD_CLAUDE_API_KEY_FILE: "/run/secrets/claude" }

      assert.deepStrictEqual(keyOf(yield* claude(file)), Option.some("key-from-a-file"))
      assert.deepStrictEqual(
        keyOf(yield* claude({ ...file, REFOOD_CLAUDE_API_KEY: "from-the-variable" })),
        Option.some("from-the-variable")
      )
    })
  )

  it.effect("starts without a key when its file cannot be read", () =>
    Effect.gen(function* () {
      const choice = yield* claude({ REFOOD_CLAUDE_API_KEY_FILE: "/run/secrets/missing" })

      assert.deepStrictEqual(choice.apiKey, Option.none())
    })
  )

  it.effect("sends the key over plain HTTP to this machine only", () =>
    Effect.gen(function* () {
      const local = yield* claude({ REFOOD_CLAUDE_BASE_URL: "http://127.0.0.1:8080" })
      const remote = yield* Effect.flip(claude({ REFOOD_CLAUDE_BASE_URL: "http://gateway.example.test" }))

      assert.deepStrictEqual(local.baseUrl, Option.some("http://127.0.0.1:8080"))
      assert.strictEqual(remote._tag, "ConfigError")
    })
  )
})
