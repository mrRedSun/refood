// The chef's model and effort, as Profile reads and changes them: one setting for the instance,
// which belongs to the Members of its first Household.
import { assert, describe, layer } from "@effect/vitest"
import { ChefModelSettings } from "@refood/domain"
import { Effect } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { E2e, inHousehold, joining, person, signedIn } from "./support/World.ts"

const path = "/api/chef-model"
const server = { model: "claude-from-the-environment", effort: "high" } as const

const read = (browser: Browser) => Effect.flatMap(browser.request("GET", path), (page) => json(ChefModelSettings, page))

const choose = (browser: Browser, choice: unknown) => browser.request("PUT", path, { json: choice })

const reset = (browser: Browser) => browser.request("DELETE", path)

const OnClaude = E2e.layerWith({
  config: {
    REFOOD_CHEF_ENGINE: "claude-agent-sdk",
    REFOOD_CLAUDE_API_KEY: "e2e-placeholder",
    REFOOD_CLAUDE_MODEL: server.model,
    REFOOD_CLAUDE_EFFORT: server.effort
  }
})

describe.skipIf(!hasTestDatabase)("the chef's model settings, end to end", () => {
  layer(OnClaude, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    // The tests share one database, so the first Household is the one this makes.
    it.effect("are read, changed and reset by the first Household's Members alone", () =>
      Effect.gen(function* () {
        const { browser: first } = yield* inHousehold(person("Olena"), "Kovals")
        const partner = yield* joining(first, person("Taras"))
        const { browser: other } = yield* inHousehold(person("Iryna"), "Shevchenky")

        assert.deepStrictEqual(yield* read(first), { server, chosen: null })

        const chosen = { model: "claude-opus-5-6", effort: "xhigh" } as const
        const put = yield* choose(partner, chosen)
        assert.strictEqual(put.status, 200, put.text)
        assert.deepStrictEqual(yield* json(ChefModelSettings, put), { server, chosen })
        assert.deepStrictEqual(yield* read(first), { server, chosen })

        for (const refused of [
          yield* other.request("GET", path),
          yield* choose(other, { model: "claude-sonnet-5-6", effort: "low" }),
          yield* reset(other)
        ]) {
          assert.strictEqual(refused.status, 403, refused.text)
          assert.include(refused.text, "ChefModelForbidden")
          assert.notInclude(refused.text, "claude-")
        }
        assert.deepStrictEqual(yield* read(first), { server, chosen })

        const back = yield* reset(first)
        assert.strictEqual(back.status, 200, back.text)
        assert.deepStrictEqual(yield* json(ChefModelSettings, back), { server, chosen: null })
      })
    )

    it.effect("take only a model and an effort the app offers", () =>
      Effect.gen(function* () {
        const { browser } = yield* signedIn(person("Petro"))
        const app = yield* E2e
        const nobody = app.browser()
        assert.strictEqual((yield* nobody.request("GET", path)).status, 401)
        assert.strictEqual((yield* choose(nobody, { model: null, effort: "low" })).status, 401)
        assert.include((yield* browser.request("GET", path)).text, "HouseholdRequired")
        assert.include((yield* reset(browser)).text, "HouseholdRequired")
        assert.strictEqual((yield* choose(browser, { model: "claude-other", effort: "low" })).status, 400)
        assert.strictEqual((yield* choose(browser, { model: null, effort: "max" })).status, 400)
      })
    )
  })

  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("are not there when the chef does not run on Claude, and say so only to those allowed", () =>
      Effect.gen(function* () {
        const { browser: first } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: other } = yield* inHousehold(person("Iryna"), "Shevchenky")
        for (const refused of [
          yield* first.request("GET", path),
          yield* choose(first, { model: null, effort: "low" }),
          yield* reset(first)
        ]) {
          assert.strictEqual(refused.status, 404, refused.text)
          assert.include(refused.text, "ChefNotOnClaude")
        }
        assert.include((yield* other.request("GET", path)).text, "ChefModelForbidden")
      })
    )
  })
})
