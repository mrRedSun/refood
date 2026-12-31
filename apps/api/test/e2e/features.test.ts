import { assert, describe, layer } from "@effect/vitest"
import { RecipeView, WeekView } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import sharp from "sharp"
import { codeChallenge } from "../../src/oidc/Flow.ts"
import { type Browser, json, type Page } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { appOrigin } from "./support/E2eApp.ts"
import { beetSalad, createRecipe, E2e, inHousehold, person, Tagged } from "./support/Scenario.ts"

// The features that later pull requests mount on the api, over the same real HTTP and Postgres as
// api.test.ts. A scenario whose feature is not reachable over HTTP yet is skipped, and its title
// says what wiring it waits for.

/**
 * Silpo configured as in production, so the live Silpo client is composed. The key is invented and
 * no SilpoConnection exists, so nothing may reach Silpo.
 */
const silpoConfig = {
  SILPO_TOKEN_KEYS: `e2e:${Buffer.alloc(32, 7).toString("base64")}`,
  SILPO_REDIRECT_URI: `${appOrigin}/silpo/callback`
}

const Image = Schema.Struct({ mediaId: Schema.String, source: Schema.String, license: Schema.String })
const WithImage = Schema.Struct({ image: Schema.NullOr(Image) })
const Listed = Schema.Struct({
  list: Schema.Struct({
    id: Schema.String,
    version: Schema.Number,
    items: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String, source: Schema.String }))
  })
})
const Refused = Schema.Struct({ _tag: Schema.String, reason: Schema.String })

/** A small JPEG, as a phone would upload it. */
const photo = Effect.promise(() =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#b02030" } })
    .jpeg()
    .toBuffer()
).pipe(Effect.map((buffer) => new Uint8Array(buffer)))

const isWebp = (bytes: Uint8Array) =>
  new TextDecoder().decode(bytes.subarray(0, 4)) === "RIFF" &&
  new TextDecoder().decode(bytes.subarray(8, 12)) === "WEBP"

/** A Monday well in the future, so plans never meet today's date rules. */
const weekStart = "2031-03-03"

/** Beet salad with nutrition on every line, so its macro total is complete. */
const countedSalad = () => {
  const salad = beetSalad("Counted beet salad")
  return {
    ...salad,
    ingredients: [
      { ...salad.ingredients[0], nutrition: { kcal: 43, proteinG: 1.6, fatG: 0.2, carbsG: 9.6 } },
      { ...salad.ingredients[1], grams: 4, nutrition: { kcal: 43, proteinG: 3.5, fatG: 1.1, carbsG: 7 } }
    ]
  }
}

// ---------------------------------------------------------------------------------------------
// An MCP client: dynamic registration, PKCE, the consent page and stateless JSON-RPC calls.

const resource = `${appOrigin}/mcp`
const verifier = "e2e-verifier-0123456789-abcdefghijklmnopqrstuvwxyz"
const redirectUri = "http://127.0.0.1/callback"

const Registered = Schema.Struct({ client_id: Schema.String })
const Tokens = Schema.Struct({ access_token: Schema.String, scope: Schema.String })
const ToolList = Schema.Struct({
  result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) })
})
const ToolCall = Schema.Struct({
  result: Schema.Struct({ isError: Schema.optionalKey(Schema.Boolean), structuredContent: Schema.Unknown })
})
const ToolFailure = Schema.Struct({ error: Schema.String })

/** A JSON-RPC answer, whether the server sent JSON or a one-event stream. */
const rpcBody = (page: Page) => {
  const data = page.text
    .split("\n")
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice("data:".length).trim())
  return data.length > 0 ? data.join("") : page.text
}

const rpc = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, page: Page) =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(rpcBody(page)).pipe(Effect.orDie)

/** Connects an MCP client for the Member signed in on `member`, with `scope` ticked on consent. */
const connectClient = (member: Browser, scope: string) =>
  Effect.gen(function* () {
    const app = yield* E2e
    // The client is another program: no cookies of the Member's, and no Origin.
    const client = app.browser()
    const registered = yield* client.request("POST", "/oauth/register", {
      origin: null,
      json: { client_name: "E2E client", redirect_uris: [redirectUri] }
    })
    assert.strictEqual(registered.status, 201, registered.text)
    const { client_id } = yield* json(Registered, registered)

    const authorize = yield* member.request(
      "GET",
      `/oauth/authorize?${new URLSearchParams({
        response_type: "code",
        client_id,
        redirect_uri: redirectUri,
        state: "e2e",
        code_challenge: codeChallenge(verifier),
        code_challenge_method: "S256",
        resource,
        scope
      }).toString()}`
    )
    assert.strictEqual(authorize.status, 302, authorize.text)
    const consentPath = authorize.headers.get("location") ?? ""
    const shown = yield* member.request("GET", consentPath)
    assert.strictEqual(shown.status, 200)
    const csrf = /name="csrf" value="([0-9a-f]+)"/u.exec(shown.text)?.[1] ?? ""
    const ticked = scope.split(" ").map((name): readonly [string, string] => ["scope", name])
    const answered = yield* member.request("POST", consentPath, {
      formPairs: [["csrf", csrf], ...ticked, ["decision", "allow"]]
    })
    assert.oneOf(answered.status, [302, 303], answered.text)
    const back = new URL(answered.headers.get("location") ?? "")
    assert.strictEqual(`${back.origin}${back.pathname}`, redirectUri)
    assert.strictEqual(back.searchParams.get("state"), "e2e")

    const exchanged = yield* client.request("POST", "/oauth/token", {
      origin: null,
      form: {
        grant_type: "authorization_code",
        client_id,
        code: back.searchParams.get("code") ?? "",
        redirect_uri: redirectUri,
        code_verifier: verifier,
        resource
      }
    })
    assert.strictEqual(exchanged.status, 200, exchanged.text)
    const tokens = yield* json(Tokens, exchanged)

    let ids = 0
    const send = (method: string, params: Record<string, unknown>) => {
      ids += 1
      const name = typeof params["name"] === "string" ? { "mcp-name": params["name"] } : {}
      return client.request("POST", "/mcp", {
        origin: null,
        headers: {
          authorization: `Bearer ${tokens.access_token}`,
          accept: "application/json, text/event-stream",
          "mcp-protocol-version": "2026-07-28",
          "mcp-method": method,
          ...name
        },
        json: {
          jsonrpc: "2.0",
          id: ids,
          method,
          params: {
            ...params,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": { name: "e2e", version: "1" },
              "io.modelcontextprotocol/clientCapabilities": {}
            }
          }
        }
      })
    }

    const listTools = Effect.gen(function* () {
      const page = yield* send("tools/list", {})
      assert.strictEqual(page.status, 200, page.text)
      return (yield* rpc(ToolList, page)).result.tools.map((tool) => tool.name)
    })

    /** A tool's structured result, and whether the server called it a failure. */
    const callTool = (name: string, args: Record<string, unknown>) =>
      Effect.gen(function* () {
        const page = yield* send("tools/call", { name, arguments: args })
        assert.strictEqual(page.status, 200, page.text)
        const { result } = yield* rpc(ToolCall, page)
        return { isError: result.isError ?? false, content: result.structuredContent }
      })

    return { scope: tokens.scope, listTools, callTool }
  })

/** A failed tool call's error tag. */
const failureOf = (content: unknown) =>
  Schema.decodeUnknownEffect(ToolFailure)(content).pipe(
    Effect.map((failure) => failure.error),
    Effect.orDie
  )

/** The Recipe titles in a `list_recipes` result, which wraps them as quoted data. */
const titlesIn = (content: unknown) =>
  Schema.decodeUnknownEffect(
    Schema.Struct({ data: Schema.Array(Schema.Struct({ content: Schema.Struct({ title: Schema.String }) })) })
  )(content).pipe(
    Effect.map((listed) => listed.data.map((recipe) => recipe.content.title)),
    Effect.orDie
  )

describe.skipIf(!hasTestDatabase)(
  hasTestDatabase
    ? "the api's imports, photos, plans, MCP and Silpo end to end"
    : "the api's imports, photos, plans, MCP and Silpo end to end (skipped: set REFOOD_TEST_DATABASE_URL, see docs/testing.md)",
  () => {
    layer(E2e.layerWith(silpoConfig), { timeout: "30 seconds", excludeTestServices: true })((it) => {
      // ---- Imports -------------------------------------------------------------------------

      it.effect.skip(
        "imports a Recipe from pasted text (waits for: ImportJobs is ImportJobs.unavailable in apps/api/src/mcp/Unavailable.ts)",
        () =>
          Effect.gen(function* () {
            const { browser } = yield* inHousehold(person("Olena"), "Kovals")
            const client = yield* connectClient(browser, "recipes:read import")
            const started = yield* client.callTool("import_recipe_from_text", {
              text: "Beet salad for 2: 400 g beetroot, 1 tbsp dill. Boil the beetroot, grate it, add the dill."
            })
            assert.isFalse(started.isError)
            const listed = yield* client.callTool("list_recipes", {})
            assert.include(yield* titlesIn(listed.content), "Beet salad")
          })
      )

      it.effect.skip(
        "imports a Recipe from a web page served locally (waits for: a GuardedFetch seam in makeServer's ServiceParts, and ImportJobs wired)",
        () => Effect.void
      )

      // ---- Photos --------------------------------------------------------------------------

      it.effect("stores an uploaded photo as WebP and serves it to its own Household only", () =>
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(browser)
          const uploaded = yield* browser.request(
            "PUT",
            `/recipes/${recipe.id}/photo/file?basedOn=${recipe.revisionId}`,
            { bytes: yield* photo }
          )
          assert.strictEqual(uploaded.status, 200, uploaded.text)
          const revised = yield* json(RecipeView, uploaded)
          assert.notStrictEqual(revised.revisionId, recipe.revisionId, "a photo is a new revision")
          const image = (yield* json(WithImage, uploaded)).image
          assert.isNotNull(image)
          const mediaId = image.mediaId
          assert.strictEqual(image.license, "uploaded")

          for (const path of [`/media/${mediaId}`, `/media/${mediaId}/thumbnail`]) {
            const served = yield* browser.request("GET", path)
            assert.strictEqual(served.status, 200, path)
            assert.strictEqual(served.headers.get("content-type"), "image/webp")
            assert.isTrue(isWebp(served.bytes), `${path} is WebP`)
          }
          const read = yield* json(WithImage, yield* browser.request("GET", `/recipes/${recipe.id}`))
          assert.strictEqual(read.image?.mediaId, mediaId)

          const { browser: stranger } = yield* inHousehold(person("Taras"), "Melnyks")
          assert.strictEqual((yield* stranger.request("GET", `/media/${mediaId}`)).status, 404)
          assert.strictEqual((yield* (yield* E2e).browser().request("GET", `/media/${mediaId}`)).status, 401)

          const stale = yield* browser.request("PUT", `/recipes/${recipe.id}/photo/file?basedOn=${recipe.revisionId}`, {
            bytes: yield* photo
          })
          assert.strictEqual(stale.status, 409)
          const text = yield* browser.request("PUT", `/recipes/${recipe.id}/photo/file?basedOn=${revised.revisionId}`, {
            bytes: new TextEncoder().encode("not an image")
          })
          assert.strictEqual(text.status, 415)
        })
      )

      it.effect("refuses a pasted photo link to an inward address before connecting", () =>
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(browser)
          for (const url of ["https://127.0.0.1/a.jpg", "https://[::1]/a.jpg", "http://198.51.100.7/a.jpg"]) {
            const chosen = yield* browser.request("PUT", `/recipes/${recipe.id}/photo`, {
              json: { basedOn: recipe.revisionId, photo: { _tag: "Link", url } }
            })
            assert.strictEqual(chosen.status, 422, url)
            assert.deepStrictEqual(yield* json(Refused, chosen), { _tag: "ImageUnavailable", reason: "refused" })
          }
          const read = yield* json(WithImage, yield* browser.request("GET", `/recipes/${recipe.id}`))
          assert.isNull(read.image)
        })
      )

      it.effect.skip(
        "finds openly licensed photos for a Recipe (waits for: a seam for PhotoSearch's HttpClient, which is the live FetchHttpClient)",
        () =>
          Effect.gen(function* () {
            const { browser } = yield* inHousehold(person("Olena"), "Kovals")
            const recipe = yield* createRecipe(browser)
            assert.strictEqual((yield* browser.request("GET", `/recipes/${recipe.id}/photos`)).status, 200)
          })
      )

      // ---- Weekly plan, shopping list and macros --------------------------------------------

      it.effect("plans a week, totals its macros and builds the Household's shopping list", () =>
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const created = yield* browser.request("POST", "/recipes", { json: countedSalad() })
          assert.strictEqual(created.status, 201)
          const counted = yield* json(RecipeView, created)
          const plain = yield* createRecipe(browser, "Plain beet salad")

          const empty = yield* json(WeekView, yield* browser.request("GET", `/api/plans/${weekStart}`))
          assert.deepStrictEqual(empty.slots, [])

          const slot = (recipeId: string, day: number) =>
            browser.request("PUT", `/api/plans/${weekStart}/slots`, {
              json: { _tag: "Add", day, meal: "dinner", recipeId, servings: 2 }
            })
          assert.strictEqual((yield* slot(counted.id, 0)).status, 200)
          assert.strictEqual((yield* slot(plain.id, 1)).status, 200)

          const week = yield* json(WeekView, yield* browser.request("GET", `/api/plans/${weekStart}`))
          assert.strictEqual(week.slots.length, 2)
          const monday = week.days[0]
          assert.strictEqual(monday?._tag, "Complete")
          // 400 g of beetroot at 43 kcal per 100 g, and 4 g of dill at 43 kcal per 100 g.
          assert.closeTo(monday?.totals.kcal ?? 0, 172 + 1.72, 0.01)
          assert.strictEqual(week.days[1]?._tag, "Partial", "the plain salad has no nutrition data")
          assert.strictEqual(week.week._tag, "Partial")
          assert.deepStrictEqual(
            week.batches.map((batch) => batch.servings),
            [],
            "one slot of each Recipe is no batch"
          )

          const generated = yield* browser.request("POST", "/api/shopping-lists/generate", { json: { weekStart } })
          assert.strictEqual(generated.status, 200, generated.text)
          const { list } = yield* json(Listed, generated)
          assert.deepStrictEqual(list.items.map((item) => item.name).sort(), ["Beetroot", "Dill"])
          assert.isTrue(list.items.every((item) => item.source === "plan"))
          const current = yield* json(Listed.fields.list, yield* browser.request("GET", "/api/shopping-lists/current"))
          assert.strictEqual(current.id, list.id)

          const { browser: stranger } = yield* inHousehold(person("Taras"), "Melnyks")
          const theirs = yield* json(WeekView, yield* stranger.request("GET", `/api/plans/${weekStart}`))
          assert.deepStrictEqual(theirs.slots, [], "another Household sees none of this plan")
          assert.strictEqual((yield* stranger.request("GET", "/api/shopping-lists/current")).status, 404)
          const foreign = yield* stranger.request("PUT", `/api/plans/${weekStart}/slots`, {
            json: { _tag: "Add", day: 0, meal: "dinner", recipeId: counted.id, servings: 2 }
          })
          assert.strictEqual(foreign.status, 404, "another Household's Recipe cannot be planned")
        })
      )

      // ---- /mcp ----------------------------------------------------------------------------

      it.effect("serves /mcp to a client authorized through the broker, within its scopes and Household", () =>
        Effect.gen(function* () {
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(browser)
          const { browser: stranger } = yield* inHousehold(person("Taras"), "Melnyks")
          const theirs = yield* createRecipe(stranger, "Taras's salad")

          const client = yield* connectClient(browser, "recipes:read recipes:write")
          assert.strictEqual(client.scope, "recipes:read recipes:write")
          const tools = yield* client.listTools
          for (const name of ["list_recipes", "get_recipe", "delete_recipe", "generate_shopping_list"]) {
            assert.include(tools, name)
          }
          for (const name of tools) {
            assert.notMatch(name, /checkout|order|payment/u, "no tool can spend money")
          }

          const listed = yield* client.callTool("list_recipes", {})
          assert.isFalse(listed.isError)
          assert.deepStrictEqual(yield* titlesIn(listed.content), ["Beet salad"])

          const deleted = yield* client.callTool("delete_recipe", { id: recipe.id, version: recipe.version })
          assert.isTrue(deleted.isError)
          assert.strictEqual(yield* failureOf(deleted.content), "MissingScope")
          assert.strictEqual((yield* browser.request("GET", `/recipes/${recipe.id}`)).status, 200, "still there")

          const foreign = yield* client.callTool("get_recipe", { id: theirs.id })
          assert.isTrue(foreign.isError)
          assert.strictEqual(yield* failureOf(foreign.content), "NotFound")
          const after = yield* json(Schema.Array(RecipeView), yield* stranger.request("GET", "/recipes"))
          assert.deepStrictEqual(
            after.map((found) => found.id),
            [theirs.id]
          )
        })
      )

      // ---- Silpo ---------------------------------------------------------------------------

      it.effect("refuses to fill a Silpo cart without a SilpoConnection, and sends nothing out", () =>
        Effect.gen(function* () {
          const app = yield* E2e
          const { browser } = yield* inHousehold(person("Olena"), "Kovals")
          const recipe = yield* createRecipe(browser)
          yield* browser.request("PUT", `/api/plans/${weekStart}/slots`, {
            json: { _tag: "Add", day: 2, meal: "lunch", recipeId: recipe.id, servings: 2 }
          })
          const { list } = yield* json(
            Listed,
            yield* browser.request("POST", "/api/shopping-lists/generate", { json: { weekStart } })
          )
          const outboundBefore = app.outbound().length

          const matched = yield* browser.request("POST", `/api/shopping-lists/${list.id}/silpo/match`)
          assert.strictEqual(matched.status, 409, matched.text)
          assert.deepStrictEqual(yield* json(Refused, matched), { _tag: "SilpoCartRefused", reason: "NotConnected" })
          const item = list.items[0]
          const synced = yield* browser.request("POST", `/api/shopping-lists/${list.id}/silpo/sync`, {
            json: {
              version: list.version,
              lines: [{ itemId: item?.id ?? "", productId: "beet-1kg", quantity: 1 }]
            }
          })
          assert.strictEqual(synced.status, 409, synced.text)
          assert.strictEqual((yield* json(Tagged, synced))._tag, "SilpoCartRefused")

          const client = yield* connectClient(browser, "silpo:cart")
          const viaMcp = yield* client.callTool("silpo_sync_cart", { items: [{ productId: "beet-1kg", quantity: 1 }] })
          assert.isTrue(viaMcp.isError)
          assert.strictEqual(yield* failureOf(viaMcp.content), "SilpoNotConnected")

          assert.deepStrictEqual(app.outbound().slice(outboundBefore), [], "nothing tried to reach Silpo")
          const after = yield* json(Listed.fields.list, yield* browser.request("GET", "/api/shopping-lists/current"))
          assert.strictEqual(after.version, list.version, "a refused sync changes nothing")
        })
      )

      it.effect.skip(
        "with the empty allowlist, a connected cart's dry run calls no Silpo tool (waits for: a route that stores a SilpoConnection, and a seam for SilpoSettings.mcpUrl so a fake Silpo MCP server can stand in)",
        () => Effect.sync(() => Option.none())
      )
    })
  }
)
