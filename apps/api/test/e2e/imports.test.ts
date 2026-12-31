import { assert, describe, layer } from "@effect/vitest"
import { ImportProgressView, ImportStage, RecipeView, RevisionEntry, StartedImport } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { type Browser, json, type Page } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { E2e, events, inHousehold, person, Tagged } from "./support/World.ts"

const recipePage = (recipe: Readonly<Record<string, unknown>>) => ({
  address: "93.184.216.34",
  html: `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "Recipe",
    ...recipe
  })}</script></head><body><h1>Recipe</h1></body></html>`
})

const syrnyky = {
  name: "Сирники",
  inLanguage: "uk",
  recipeIngredient: ["500 г кисломолочного сиру", "2 яйця"],
  recipeInstructions: ["Змішати сир з яйцями.", "Смажити на малому вогні."]
}
const page = "https://recipes.example.com/syrnyky"
const withoutServings = "https://recipes.example.com/syrnyky-no-yield"

const documents = new Map([
  [page, recipePage({ ...syrnyky, recipeYield: 4 })],
  [withoutServings, recipePage(syrnyky)]
])

const start = (browser: Browser, payload: unknown) => browser.request("POST", "/api/imports", { json: payload })

const started = (answer: Page) => {
  assert.strictEqual(answer.status, 202, answer.text)
  return json(StartedImport, answer)
}

const follow = (browser: Browser, id: string) =>
  Effect.flatMap(browser.request("GET", `/api/imports/${id}/events`), (answer) => events(ImportProgressView, answer))

const recipeOf = (browser: Browser, progress: ImportProgressView | undefined) =>
  Effect.gen(function* () {
    const id = Option.getOrThrow(progress?.recipeId ?? Option.none())
    return yield* json(RecipeView, yield* browser.request("GET", `/api/recipes/${id}`))
  })

describe.skipIf(!hasTestDatabase)("imports end to end", () => {
  layer(E2e.layerWith({ documents }), { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("imports a page into a Recipe of the Household, and answers a late reader the same", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena", "uk"), "Коваль")
        const { id } = yield* started(yield* start(browser, { _tag: "Page", url: page }))
        const last = (yield* follow(browser, id)).at(-1)
        assert.strictEqual(last?.stage._tag, "Completed")
        const recipe = yield* recipeOf(browser, last)
        assert.strictEqual(recipe.content.title, "Сирники")
        assert.strictEqual(recipe.content.servings, 4)
        const history = yield* json(
          Schema.Array(RevisionEntry),
          yield* browser.request("GET", `/api/recipes/${recipe.id}/revisions`)
        )
        assert.strictEqual(history.length, 1)

        // A client that comes back reads the saved outcome, once.
        assert.deepStrictEqual(yield* follow(browser, id), last === undefined ? [] : [last])
        const listed = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes?q=СИРНИКИ"))
        assert.strictEqual(listed.length, 1, "Cyrillic search ignores case")
      })
    )

    it.effect("asks for the servings a page leaves out, and saves with the answer", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena", "uk"), "Коваль")
        const { id } = yield* started(yield* start(browser, { _tag: "Page", url: withoutServings }))
        const waiting = (yield* follow(browser, id)).at(-1)
        assert.deepStrictEqual(waiting?.stage, ImportStage.cases.NeedsInput.make({ ask: "enterServings" }))
        const supply = () => browser.request("PUT", `/api/imports/${id}/servings`, { json: { servings: 3 } })
        const done = yield* json(ImportProgressView, yield* supply())
        assert.strictEqual((yield* recipeOf(browser, done)).content.servings, 3)
        assert.strictEqual((yield* supply()).status, 409)
      })
    )

    it.effect("reads pasted text and an uploaded photo through the model", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const extraction = {
          found: true,
          title: "Toast",
          locale: "en",
          servings: 1,
          ingredients: [{ name: "Bread", quantity: 2, unit: "piece", quote: "2 slices of bread" }],
          steps: ["Toast the bread."],
          englishSearch: "toast"
        }
        model.extract(extraction)
        const text = yield* started(yield* start(browser, { _tag: "Text", text: "Toast: 2 slices of bread." }))
        assert.strictEqual((yield* recipeOf(browser, (yield* follow(browser, text.id)).at(-1))).content.title, "Toast")

        model.extract({ ...extraction, title: "Toast from a photo" })
        const upload = (bytes: Uint8Array) => browser.request("POST", "/api/imports/photo", { bytes })
        const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
        const photo = yield* started(yield* upload(jpeg))
        assert.strictEqual(
          (yield* recipeOf(browser, (yield* follow(browser, photo.id)).at(-1))).content.title,
          "Toast from a photo"
        )
        const refused = yield* upload(new TextEncoder().encode("not a photo"))
        assert.strictEqual((yield* json(Tagged, refused))._tag, "ImageUnsupported")
        const tooLarge = yield* upload(new Uint8Array(64 * 1024 + 1))
        assert.strictEqual((yield* json(Tagged, tooLarge))._tag, "ImageTooLarge")
      })
    )

    it.effect("ends in a typed failure for a link that cannot be read", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        for (const [url, reason] of [
          ["https://recipes.example.com/missing", "sourceUnavailable"],
          ["http://127.0.0.1/admin", "unsupportedSource"]
        ] as const) {
          const { id } = yield* started(yield* start(browser, { _tag: "Page", url }))
          assert.deepStrictEqual(
            (yield* follow(browser, id)).at(-1)?.stage,
            ImportStage.cases.Failed.make({ reason }),
            url
          )
        }
      })
    )

    it.effect("answers another Household's Member as if the job did not exist", () =>
      Effect.gen(function* () {
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const { id } = yield* started(yield* start(browser, { _tag: "Page", url: withoutServings }))
        yield* follow(browser, id)
        for (const [method, path, body] of [
          ["GET", "", undefined],
          ["GET", "/events", undefined],
          ["PUT", "/servings", { servings: 2 }],
          ["POST", "/cancel", undefined]
        ] as const) {
          const answer = yield* stranger.request(
            method,
            `/api/imports/${id}${path}`,
            body === undefined ? {} : { json: body }
          )
          assert.strictEqual(answer.status, 404, `${method} ${path}`)
          assert.strictEqual((yield* json(Tagged, answer))._tag, "ImportJobNotFound")
        }
        const mine = yield* json(ImportProgressView, yield* browser.request("GET", `/api/imports/${id}`))
        assert.strictEqual(mine.stage._tag, "NeedsInput")
        assert.strictEqual((yield* browser.request("POST", `/api/imports/${id}/cancel`)).status, 204)
      })
    )
  })
})
