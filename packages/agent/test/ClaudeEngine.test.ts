import { assert, describe, it } from "@effect/vitest"
import { type AgentEvent, type ChefModelChoice, ChefModelUnavailable } from "@refood/domain"
import { Duration, Effect, Fiber, Layer, Option, Stream } from "effect"
import { existsSync, readdirSync } from "node:fs"
import { AgentRuntime, ChefEngineSettings } from "../src/index.ts"
import {
  borshch,
  callsTools,
  fakeKitchen,
  outcomes,
  owner,
  says,
  scriptedModel,
  tags,
  threadId,
  world
} from "./fakes.ts"
import {
  type ClaudeTurn,
  claudeSettings,
  fakeClaude,
  keyRefused,
  overloaded,
  rateLimited,
  tooManyRequests
} from "./support/fakeClaude.ts"
import { madeUpShop, madeUpSilpoSurface } from "./support/madeUpSilpo.ts"

// What only the Claude engine does: how it shuts Claude Code off from everything but refood's tools,
// and what a Member gets when Claude cannot answer. The rules every engine keeps are tested on both
// in the other files.

const said = (events: readonly AgentEvent[]) =>
  events.flatMap((event) => (event._tag === "TextDelta" ? [event.text] : [])).join("")

/** A turn on a Claude that plays `turns`, with another engine that would answer "From the other.". */
const turnWith = (...turns: readonly ClaudeTurn[]) => {
  const claude = fakeClaude(turns)
  const model = scriptedModel(says("From the other."))
  const kitchen = fakeKitchen()
  return { claude, ...world({ claude, model, kitchen }) }
}

describe("the Claude Code process", () => {
  it.effect("has no built-in tool, reads no setting, and keeps no session", () =>
    Effect.gen(function* () {
      const { claude, run } = turnWith(says("Hello."))
      const events = yield* run("Hi")

      assert.strictEqual(said(events), "Hello.")
      const options = claude.runs[0]?.options
      assert.deepStrictEqual(options?.tools, [])
      assert.deepStrictEqual(options?.settingSources, [])
      assert.deepStrictEqual(options?.skills, [])
      assert.deepStrictEqual(options?.plugins, [])
      assert.deepStrictEqual(options?.allowedTools, ["mcp__refood__*"])
      assert.deepStrictEqual(Object.keys(options?.mcpServers ?? {}), ["refood"])
      assert.strictEqual(options?.strictMcpConfig, true)
      assert.strictEqual(options?.permissionMode, "dontAsk")
      assert.strictEqual(options?.persistSession, false)
      assert.isTrue(claude.runs[0]?.closed)
    })
  )

  it.effect("gets an environment of its own, and directories that go with the turn", () =>
    Effect.gen(function* () {
      const seen: string[] = []
      const claude = fakeClaude([says("Hello.")], () => {
        const cwd = claude.runs[0]?.options.cwd ?? ""
        seen.push(cwd, ...readdirSync(cwd))
      })
      yield* world({ claude, model: scriptedModel(says("")) }).run("Hi")

      const env = claude.runs[0]?.options.env ?? {}
      // Nothing of the server's environment is passed on: these names are all there is.
      assert.deepStrictEqual(
        Object.keys(env).filter((name) => !/^(CLAUDE_|MAX_MCP|DISABLE_|ENABLE_)/u.test(name)),
        ["PATH", "HOME", "TMPDIR", "ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_DEFAULT_HAIKU_MODEL"]
      )
      // The working directory was empty while Claude ran, and is gone afterwards.
      assert.strictEqual(seen.length, 1)
      assert.isFalse(existsSync(seen[0] ?? ""))
    })
  )

  it.effect("compacts its context at a window of 250,000 tokens", () =>
    Effect.gen(function* () {
      const { claude, run } = turnWith(says("Hello."))
      yield* run("Hi")

      assert.strictEqual(claude.runs[0]?.options.env?.["CLAUDE_CODE_AUTO_COMPACT_WINDOW"], "250000")
    })
  )

  it.effect("is offered refood's tools and no way to order", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([says("Hello.")])
      const mcp = madeUpSilpoSurface(madeUpShop())
      yield* world({ claude, model: scriptedModel(says("")), mcp }).run("Hi")

      const listed = claude.runs[0]?.tools ?? []
      assert.include(listed, "silpo_sync_cart")
      assert.include(listed, "suggest_recipe")
      assert.include(listed, "propose_pantry_update")
      assert.include(listed, "propose_week")
      // Beside the shop's, the chat adds only its own three tools, and none writes.
      const chatOnly = new Set(["suggest_recipe", "propose_pantry_update", "propose_week"])
      assert.deepStrictEqual(
        listed.filter((name) => !chatOnly.has(name) && !name.startsWith("silpo_")),
        []
      )
      assert.deepStrictEqual(
        listed.filter((name) => /order|checkout|pay/iu.test(name)),
        []
      )
    })
  )

  it.effect("is not used when its session offers a tool of its own", () =>
    Effect.gen(function* () {
      const { run, model } = turnWith({ messages: [{ type: "system", subtype: "init", tools: ["Bash"] }] })
      const events = yield* run("Hi")

      assert.include(said(events), "From the other.")
      assert.strictEqual(model.asked.length, 1)
    })
  )
})

describe("the model chosen in the app", () => {
  const asked = (claude: ReturnType<typeof fakeClaude>) =>
    claude.runs.map(({ options }) => [options.model, options.effort, options.env?.["ANTHROPIC_DEFAULT_HAIKU_MODEL"]])

  it.effect("is asked from the next turn on, without a restart, and dropped again when cleared", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([says("Hello.")])
      let choice = Option.none<ChefModelChoice>()
      const { layer } = world({ claude, model: scriptedModel(says("")), chefModel: Effect.sync(() => choice) })

      // One runtime for all three turns, as a running server has.
      yield* Effect.gen(function* () {
        const runtime = yield* AgentRuntime
        const ask = Stream.runCollect(runtime.run({ viewer: owner, threadId, message: "Hi", locale: "en" }))
        yield* ask
        choice = Option.some({ model: "claude-opus-5-6", effort: "xhigh" })
        yield* ask
        choice = Option.some({ model: null, effort: "low" })
        yield* ask
      }).pipe(Effect.provide(layer))

      assert.deepStrictEqual(asked(claude), [
        ["claude-sonnet-5-6", "medium", "claude-sonnet-5-6"],
        ["claude-opus-5-6", "xhigh", "claude-opus-5-6"],
        ["claude-sonnet-5-6", "low", "claude-sonnet-5-6"]
      ])
    })
  )

  it.effect("leaves the server's settings when it cannot be read", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([says("Hello.")])
      const chefModel = Effect.fail(new ChefModelUnavailable({ cause: "the database is away" }))
      const events = yield* world({ claude, model: scriptedModel(says("")), chefModel }).run("Hi")

      assert.strictEqual(said(events), "Hello.")
      assert.deepStrictEqual(asked(claude), [["claude-sonnet-5-6", "medium", "claude-sonnet-5-6"]])
    })
  )
})

describe("when Claude cannot answer", () => {
  const unavailable = "Claude can’t be used right now, so the usual model is answering."
  const cases: readonly (readonly [string, ClaudeTurn, string])[] = [
    ["a rate limit", tooManyRequests, "Claude’s usage limit is used up, so the usual model is answering."],
    [
      "a spent allowance, with when it returns",
      rateLimited(Date.UTC(2027, 0, 2, 14, 30) / 1000),
      "Claude’s usage limit is used up until 2 January at 16:30, so the usual model is answering."
    ],
    ["a refused key", keyRefused, unavailable],
    ["an overloaded gateway", overloaded, unavailable],
    ["a session that ends without a result", { messages: [] }, unavailable]
  ]

  for (const [name, turn, notice] of cases) {
    it.effect(`says so and lets the other engine answer: ${name}`, () =>
      Effect.gen(function* () {
        const { run, threads } = turnWith(turn)
        const events = yield* run("Hi")

        assert.strictEqual(said(events), `${notice}\n\nFrom the other.`)
        assert.strictEqual(tags(events).at(-1), "Done")
        assert.strictEqual(threads.messages.at(-1)?.text, said(events))
      })
    )
  }

  it.effect("falls back without starting Claude when there is no key, in the Member's language", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([says("Never said.")])
      const keyless = Layer.merge(
        claude.layer,
        Layer.succeed(ChefEngineSettings, { ...claudeSettings, apiKey: Option.none() })
      )
      const model = scriptedModel(says("Від іншої."))
      const events = yield* world({ chef: keyless, model }).run("Привіт", { locale: "uk" })

      assert.strictEqual(said(events), "Claude зараз недоступний, тож відповідає звичайна модель.\n\nВід іншої.")
      assert.strictEqual(claude.runs.length, 0)
    })
  )

  it.effect("does not repeat what Claude already did", () =>
    Effect.gen(function* () {
      const { run, model, kitchen } = turnWith(
        callsTools(["update_recipe", { id: borshch, title: "Green borshch" }]),
        tooManyRequests
      )
      const events = yield* run("Rename my borshch to green borshch")

      assert.deepStrictEqual(outcomes(events), ["update_recipe:succeeded"])
      assert.deepStrictEqual(kitchen.executed, ["update_recipe"])
      // The other engine reads the call and its result, and one checkpoint undoes the turn.
      assert.include(model.asked[0]?.prompt, "Green borshch")
      assert.include(model.asked[0]?.prompt, "tool-result")
      assert.strictEqual(events.filter((event) => event._tag === "Checkpoint").length, 1)
    })
  )

  it.live("answers with the other engine while four chats already have Claude", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([Stream.never])
      const { layer } = world({ claude, model: scriptedModel(says("From the other.")) })
      const events = yield* Effect.gen(function* () {
        const runtime = yield* AgentRuntime
        const ask = Stream.runCollect(runtime.run({ viewer: owner, threadId, message: "Hi", locale: "en" }))
        const waiting = yield* Effect.forEach([1, 2, 3, 4], () => Effect.forkChild(ask))
        yield* Effect.sleep(Duration.millis(10)).pipe(Effect.repeat({ until: () => claude.runs.length === 4 }))
        const fifth = yield* ask
        yield* Fiber.interruptAll(waiting)
        return fifth
      }).pipe(Effect.provide(layer))

      assert.strictEqual(
        said(events),
        "Claude is busy with other chats, so the usual model is answering.\n\nFrom the other."
      )
      assert.strictEqual(claude.runs.length, 4)
    })
  )
})
