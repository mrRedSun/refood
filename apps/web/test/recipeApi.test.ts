import { assert, describe, it } from "@effect/vitest"
import { AggregateVersion, CommonsFile, MediaId, MemberId, RecipeId, RecipeRevisionId } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { RecipeApi } from "../src/features/recipes/api/RecipeApi.ts"
import { recipeIds, syrnykyContent } from "./kitchen.ts"

interface Seen {
  readonly method: string
  readonly url: string
}

const mediaId = MediaId.make("7a8b9c0d-1e2f-4a3b-8c4d-5e6f7a8b9c0d")
const authorId = MemberId.make("8b9c0d1e-2f3a-4b4c-9d5e-6f7a8b9c0d1e")

const recipeJson = {
  id: recipeIds.syrnyky,
  revisionId: recipeIds.second,
  revisionNumber: 2,
  version: 2,
  content: {
    title: "Syrnyky",
    locale: "en",
    servings: 2,
    ingredients: [],
    steps: []
  },
  image: {
    mediaId,
    source: "wikimediaCommons",
    license: "CC-BY",
    sourceUrl: "https://commons.wikimedia.org/wiki/File:Syrnyky.jpg",
    author: "Olena Test"
  },
  authorId,
  revisedAt: "2026-01-01T00:00:00.000Z"
}

const answering = (table: Readonly<Record<string, readonly [status: number, body: unknown]>>) => {
  const seen: Seen[] = []
  const client = HttpClient.make((request, url) => {
    seen.push({ method: request.method, url: url.toString() })
    const answer = table[`${request.method} ${url.pathname}`] ?? [404, { _tag: "RecipeNotFound" }]
    const [status, body] = answer
    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        new Response(status === 204 ? null : JSON.stringify(body), {
          status,
          headers: { "content-type": "application/json" }
        })
      )
    )
  })
  return {
    seen,
    layer: RecipeApi.layer("https://refood.example.org").pipe(
      Layer.provide(Layer.succeed(HttpClient.HttpClient, client))
    )
  }
}

describe("RecipeApi over /api/recipes/*", () => {
  it.effect("lists recipes and maps stored images to /media/* URLs", () => {
    const api = answering({ "GET /api/recipes": [200, [recipeJson]] })
    return Effect.gen(function* () {
      const recipes = yield* (yield* RecipeApi).list("syr")
      assert.strictEqual(recipes.length, 1)
      assert.strictEqual(recipes[0]?.id, recipeIds.syrnyky)
      assert.deepStrictEqual(
        recipes[0]?.photo,
        Option.some({
          url: `/media/${mediaId}`,
          thumbnailUrl: `/media/${mediaId}/thumbnail`,
          license: "CC-BY",
          author: Option.some("Olena Test"),
          sourceUrl: Option.some("https://commons.wikimedia.org/wiki/File:Syrnyky.jpg")
        })
      )
      assert.deepStrictEqual(api.seen, [{ method: "GET", url: "https://refood.example.org/api/recipes?q=syr" }])
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("maps RecipeNotFound to RecipeGone", () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip((yield* RecipeApi).get(RecipeId.make(recipeIds.borshch)))
      assert.strictEqual(error._tag, "RecipeGone")
    }).pipe(Effect.provide(answering({}).layer))
  )

  it.effect("maps RevisionPurged on undelete to RecipeGone", () => {
    const api = answering({
      [`POST /api/recipes/${recipeIds.syrnyky}/undelete`]: [410, { _tag: "RevisionPurged" }]
    })
    return Effect.gen(function* () {
      const error = yield* Effect.flip((yield* RecipeApi).undelete(recipeIds.syrnyky, AggregateVersion.make(3)))
      assert.strictEqual(error._tag, "RecipeGone")
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("creates, revises, removes, undeletes and restores recipes", () => {
    const api = answering({
      "POST /api/recipes": [201, recipeJson],
      [`PUT /api/recipes/${recipeIds.syrnyky}`]: [200, recipeJson],
      [`DELETE /api/recipes/${recipeIds.syrnyky}`]: [204, null],
      [`POST /api/recipes/${recipeIds.syrnyky}/undelete`]: [200, recipeJson],
      [`GET /api/recipes/${recipeIds.syrnyky}/revisions`]: [
        200,
        [{ id: recipeIds.first, number: 1, content: null, image: null, createdAt: "2026-01-01T00:00:00.000Z" }]
      ],
      [`POST /api/recipes/${recipeIds.syrnyky}/restore`]: [200, recipeJson]
    })
    return Effect.gen(function* () {
      const recipes = yield* RecipeApi
      assert.strictEqual((yield* recipes.create(syrnykyContent)).id, recipeIds.syrnyky)
      assert.strictEqual(
        (yield* recipes.revise(recipeIds.syrnyky, recipeIds.second, syrnykyContent)).id,
        recipeIds.syrnyky
      )
      yield* recipes.remove(recipeIds.syrnyky, AggregateVersion.make(2))
      assert.strictEqual((yield* recipes.undelete(recipeIds.syrnyky, AggregateVersion.make(3))).id, recipeIds.syrnyky)
      const history = yield* recipes.history(recipeIds.syrnyky)
      assert.strictEqual(history.length, 1)
      assert.isTrue(Option.isNone(history[0]?.content ?? Option.none()))
      assert.strictEqual(
        (yield* recipes.restore(recipeIds.syrnyky, recipeIds.first, recipeIds.second)).id,
        recipeIds.syrnyky
      )
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("searches, chooses and uploads photos and maps rejections", () => {
    const api = answering({
      [`GET /api/recipes/${recipeIds.syrnyky}/photos`]: [
        200,
        {
          candidates: [
            {
              ref: { _tag: "Commons", file: "Syrnyky.jpg" },
              title: "Syrnyky",
              thumbnailUrl: "/api/recipes/photos/preview?ref=x",
              imageUrl: "https://upload.wikimedia.org/full.jpg",
              credit: {
                license: "CC0",
                sourceUrl: "https://commons.wikimedia.org/wiki/File:Syrnyky.jpg",
                author: null
              }
            }
          ],
          unavailable: ["openverse"],
          englishOnly: []
        }
      ],
      [`PUT /api/recipes/${recipeIds.syrnyky}/photo`]: [200, recipeJson],
      [`PUT /api/recipes/${recipeIds.syrnyky}/photo/file`]: [413, { _tag: "ImageTooLarge" }]
    })
    return Effect.gen(function* () {
      const recipes = yield* RecipeApi
      const search = yield* recipes.findPhotos(recipeIds.syrnyky, Option.none())
      assert.strictEqual(search.offers.length, 1)
      assert.strictEqual(search.offers[0]?.photo.thumbnailUrl, "/api/recipes/photos/preview?ref=x")
      yield* recipes.findPhotos(recipeIds.syrnyky, Option.some("cheese pancakes"))
      assert.deepStrictEqual(
        api.seen.map(({ url }) => new URL(url).search),
        ["", "?q=cheese+pancakes"]
      )
      assert.deepStrictEqual(search.unavailable, ["openverse"])
      const picked = yield* recipes.choosePhoto(recipeIds.syrnyky, recipeIds.second, {
        _tag: "Found",
        ref: { _tag: "Commons", file: CommonsFile.make("Syrnyky.jpg") }
      })
      assert.strictEqual(picked.id, recipeIds.syrnyky)
      const rejected = yield* Effect.flip(
        recipes.choosePhoto(recipeIds.syrnyky, RecipeRevisionId.make(recipeIds.second), {
          _tag: "Upload",
          file: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" })
        })
      )
      assert.deepStrictEqual(rejected._tag, "PhotoRejected")
      if (rejected._tag === "PhotoRejected") {
        assert.strictEqual(rejected.reason, "tooLarge")
      }
    }).pipe(Effect.provide(api.layer))
  })

  const translationPath = `GET /api/recipes/${recipeIds.syrnyky}/revisions/${recipeIds.second}/translations/uk`
  const translated = {
    recipeId: recipeIds.syrnyky,
    revisionId: recipeIds.second,
    locale: "uk",
    translatorVersion: "test-1",
    fields: { title: "translated", details: "translated", ingredients: "translated", steps: "translated" },
    content: { ...recipeJson.content, title: "Сирники" }
  }

  it.effect("reads a revision in the other language", () => {
    const api = answering({ [translationPath]: [200, translated] })
    return Effect.gen(function* () {
      const content = yield* (yield* RecipeApi).translate(recipeIds.syrnyky, recipeIds.second, "uk")
      assert.strictEqual(content.title, "Сирники")
    }).pipe(Effect.provide(api.layer))
  })

  it.effect("says how long a translation limit lasts, and tells a failed or vanished one apart", () =>
    Effect.gen(function* () {
      const failing = (status: number, body: unknown) =>
        Effect.gen(function* () {
          const recipes = yield* RecipeApi
          return yield* Effect.flip(recipes.translate(recipeIds.syrnyky, recipeIds.second, "uk"))
        }).pipe(Effect.provide(answering({ [translationPath]: [status, body] }).layer))
      const limited = yield* failing(429, { _tag: "TranslationRateLimited", retryAfterSeconds: 90 })
      assert.strictEqual(limited._tag, "TranslationLimited")
      assert.strictEqual(limited._tag === "TranslationLimited" ? limited.retryAfterSeconds : 0, 90)
      assert.strictEqual((yield* failing(503, { _tag: "TranslationFailed" }))._tag, "ApiUnavailable")
      assert.strictEqual((yield* failing(410, { _tag: "RevisionPurged" }))._tag, "RecipeGone")
    })
  )

  it.effect("lists deleted Recipes", () => {
    const api = answering({ "GET /api/recipes/deleted": [200, [recipeJson]] })
    return Effect.gen(function* () {
      const deleted = yield* (yield* RecipeApi).listDeleted
      assert.deepStrictEqual(
        deleted.map((recipe) => recipe.id),
        [recipeIds.syrnyky]
      )
    }).pipe(Effect.provide(api.layer))
  })
})
