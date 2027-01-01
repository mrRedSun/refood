import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatThread, ImportJobId, ImportProgressView, RecipeView } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { callsTool, says } from "./support/ScriptedModel.ts"
import { E2e, events, importedRecipe, inHousehold, person } from "./support/World.ts"

// An import that refood's own chat starts saves its Recipe by itself; one an outside client starts
// over `/mcp` keeps the draft for that client to save.

const page = "https://recipes.example.com/soup"
const documents = new Map([
  [
    page,
    {
      address: "93.184.216.34",
      html: `<!doctype html><script type="application/ld+json">${JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Recipe",
        name: "Soup",
        inLanguage: "en",
        recipeYield: 4,
        recipeIngredient: ["1 l water", "2 potatoes"],
        recipeInstructions: ["Boil the water.", "Add the potatoes."]
      })}</script>`
    }
  ]
])

const toast = {
  found: true,
  title: "Toast",
  locale: "en",
  servings: 1,
  ingredients: [{ name: "Bread", quantity: 2, unit: "piece", quote: "2 slices of bread" }],
  steps: ["Toast the bread."],
  englishSearch: "toast"
}

const titles = (browser: Browser) =>
  Effect.flatMap(browser.request("GET", "/api/recipes"), (answer) => json(Schema.Array(RecipeView), answer)).pipe(
    Effect.map((recipes) => recipes.map((recipe) => recipe.content.title).sort())
  )

const turn = (browser: Browser, message: string) =>
  Effect.gen(function* () {
    const thread = yield* json(ChatThread, yield* browser.request("POST", "/api/chat/threads"))
    const answer = yield* browser.request("POST", `/api/chat/threads/${thread.id}/turns`, {
      json: { message, locale: "en" }
    })
    return yield* events(AgentEvent, answer)
  })

const present = <A>(value: A | undefined): A => Option.getOrThrow(Option.fromNullishOr(value))

const jobOf = (answered: readonly AgentEvent[]) =>
  present(
    answered
      .flatMap((event) => (event._tag === "Card" && event.card._tag === "ImportJob" ? [event.card.jobId] : []))
      .at(0)
  )

/** The job's last progress, once it has ended. */
const finished = (browser: Browser, id: ImportJobId) =>
  browser.request("GET", `/api/imports/${id}/events`).pipe(
    Effect.flatMap((answer) => events(ImportProgressView, answer)),
    Effect.map((progress) => present(progress.at(-1)))
  )

const McpAnswer = Schema.Struct({
  result: Schema.Struct({ structuredContent: Schema.Json })
})

/** One stateless `tools/call`, as an outside MCP client sends it. */
const callTool = (client: Browser, token: string, name: string, args: Readonly<Record<string, unknown>>) =>
  Effect.gen(function* () {
    const answer = yield* client.request("POST", "/mcp", {
      origin: null,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": name
      },
      json: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name,
          arguments: args,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
            "io.modelcontextprotocol/clientCapabilities": {}
          }
        }
      }
    })
    assert.strictEqual(answer.status, 200, answer.text)
    const body = answer.text
      .split("\n")
      .find((line) => line.startsWith("data: "))
      ?.slice("data: ".length)
    const decoded = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(McpAnswer))(body ?? answer.text)
    return decoded.result.structuredContent
  }).pipe(Effect.orDie)

describe.skipIf(!hasTestDatabase)("imports started from a chat or over /mcp", () => {
  layer(E2e.layerWith({ documents }), { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("saves the Recipe of an import the Member applies from a proposal", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* importedRecipe(browser, model)
        model.script(
          callsTool("get_recipe", { id: recipe.id }),
          callsTool("import_recipe_from_url", { url: page }),
          says("Tap to import it.")
        )
        const answered = yield* turn(browser, `Read my salad, then import ${page}`)
        const proposal = present(answered.find((event) => event._tag === "Proposal"))
        assert.strictEqual(proposal.action.tool, "import_recipe_from_url")

        const applied = yield* events(
          AgentEvent,
          yield* browser.request("POST", "/api/chat/actions", { json: proposal.action })
        )
        const done = yield* finished(browser, jobOf(applied))
        assert.strictEqual(done.stage._tag, "Completed")
        assert.isTrue(Option.isSome(done.recipeId))
        assert.deepStrictEqual(yield* titles(browser), ["Beet salad", "Soup"])
      })
    )

    it.effect("saves exactly one Recipe when a chat turn ends before its import does", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const slow = yield* model.hold
        model.extract(toast)
        model.script(callsTool("import_recipe_from_text", { text: "Toast: 2 slices of bread." }), says("Started."))
        const answered = yield* turn(browser, "Import this toast")
        assert.strictEqual(answered.at(-1)?._tag, "Done")
        yield* slow.started
        assert.deepStrictEqual(yield* titles(browser), [])

        yield* slow.release
        const id = jobOf(answered)
        const done = yield* finished(browser, id)
        assert.strictEqual(done.stage._tag, "Completed")
        assert.deepStrictEqual(yield* titles(browser), ["Toast"])
        assert.include(model.streamed.at(-1)?.prompt ?? "", "do not save it again")

        // A later turn that asks after the job reads which Recipe it saved.
        model.script(callsTool("get_import_job", { jobId: id }), says("Saved."))
        yield* turn(browser, "How is the toast?")
        assert.include(model.streamed.at(-1)?.prompt ?? "", Option.getOrThrow(done.recipeId))
      })
    )

    it.effect("keeps the draft of an import an outside client starts, and saves nothing", () =>
      Effect.gen(function* () {
        const app = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const created = yield* browser.request("POST", "/api/mcp-access/tokens", {
          json: { name: "script", scopes: ["import"], expiresInDays: 1 }
        })
        const { secret } = yield* json(Schema.Struct({ secret: Schema.String }), created)
        const client = app.browser()

        const started = yield* callTool(client, secret, "import_recipe_from_url", { url: page })
        const { jobId } = yield* Schema.decodeUnknownEffect(Schema.Struct({ jobId: ImportJobId }))(started)
        assert.deepStrictEqual(started, { jobId })
        const done = yield* finished(browser, jobId)
        assert.strictEqual(done.stage._tag, "Completed")
        assert.isTrue(Option.isNone(done.recipeId))
        assert.deepStrictEqual(yield* titles(browser), [])
        const job = yield* callTool(client, secret, "get_import_job", { jobId })
        assert.include(JSON.stringify(job), '"Boil the water."')
      })
    )
  })
})
