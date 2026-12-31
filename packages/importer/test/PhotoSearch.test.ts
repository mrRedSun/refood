import { assert, describe, it } from "@effect/vitest"
import { CommonsFile, OpenverseImageId } from "@refood/domain"
import { Effect, Fiber, Layer, Option, Redacted } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import {
  commonsFileName,
  commonsLicense,
  GuardedFetch,
  openverseLicense,
  PhotoSearch,
  PhotoSearchSettings
} from "../src/index.ts"

const commonsPage = (name: string, license: string, artist = '<a href="//x">Оля &amp; Co</a>') => ({
  title: `File:${name}`,
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/wikipedia/commons/a/a7/${encodeURIComponent(name)}`,
      thumburl: `https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/${encodeURIComponent(name)}/1920px-x.jpg`,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}`,
      mime: "image/jpeg",
      extmetadata: { License: { value: license }, Artist: { value: artist } }
    }
  ]
})

const openverseImage = {
  id: "3b33735e-176b-47e9-9214-fcc8096fac53",
  title: "Borscht",
  url: "https://live.staticflickr.com/1/2_b.jpg",
  creator: "Invented Author",
  license: "by",
  foreign_landing_url: "https://www.flickr.com/photos/x/1",
  thumbnail: "https://api.openverse.org/v1/images/x/thumb/"
}

/** What a fake source answers: a JSON body, a status, or nothing at all. */
type Answer = { readonly body: string; readonly status?: number } | "hang"

const json = (value: unknown): Answer => ({ body: JSON.stringify(value) })

interface Answers {
  readonly commonsSearch?: Answer
  readonly commonsTitles?: Answer
  readonly wikipedia?: Answer
  readonly openverse?: Answer
  readonly theMealDb?: Answer
}

const defaults: Required<Answers> = {
  commonsSearch: json({ query: { pages: [commonsPage("Search.jpg", "cc-by-sa-4.0")] } }),
  commonsTitles: json({ query: { pages: [commonsPage("Linked.jpg", "cc0", "")] } }),
  wikipedia: json({
    type: "standard",
    originalimage: { source: "https://upload.wikimedia.org/wikipedia/commons/a/a7/Linked.jpg?utm=1" }
  }),
  openverse: json({ results: [openverseImage] }),
  theMealDb: json({
    meals: [{ strImageSource: "https://commons.wikimedia.org/wiki/File:Meal.jpg" }, { strImageSource: null }]
  })
}

const answerFor = (url: URL, answers: Required<Answers>): Answer => {
  if (url.hostname === "commons.wikimedia.org") {
    return url.searchParams.has("titles") ? answers.commonsTitles : answers.commonsSearch
  }
  if (url.hostname.endsWith("wikipedia.org")) {
    return answers.wikipedia
  }
  return url.hostname === "api.openverse.org" ? answers.openverse : answers.theMealDb
}

const setup = (answers: Answers = {}, theMealDbKey = Option.some(Redacted.make("test-key"))) => {
  const requests: { readonly url: URL; readonly userAgent: string | undefined }[] = []
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      requests.push({ url, userAgent: request.headers["user-agent"] })
      const answer = answerFor(url, { ...defaults, ...answers })
      return answer === "hang"
        ? Effect.never
        : Effect.succeed(
            HttpClientResponse.fromWeb(request, new Response(answer.body, { status: answer.status ?? 200 }))
          )
    })
  )
  const fetcher = Layer.succeed(GuardedFetch, {
    get: (url) =>
      Effect.succeed({
        url: new URL(url.includes("redirected") ? "https://elsewhere.example/x.jpg" : url),
        contentType: "image/jpeg",
        charset: undefined,
        body: new Uint8Array([1])
      })
  })
  const layer = PhotoSearch.layer.pipe(
    Layer.provide([http, fetcher, Layer.succeed(PhotoSearchSettings, { userAgent: "test-agent", theMealDbKey })])
  )
  return { layer, requests }
}

const find = (dish = "Борщ") => Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.find(dish))

const names = (candidates: readonly { readonly title: string }[]) => candidates.map((candidate) => candidate.title)

describe("license filter", () => {
  it("accepts CC0, public domain, CC BY and CC BY-SA", () => {
    for (const [code, license] of [
      ["cc0", "CC0"],
      ["pd", "PD"],
      ["pd-old", "PD"],
      ["cc-by-2.0", "CC-BY"],
      ["cc-by-3.0-de", "CC-BY"],
      ["cc-by-sa-4.0", "CC-BY-SA"],
      ["cc-by-sa-3.0-migrated", "CC-BY-SA"]
    ] as const) {
      assert.strictEqual(commonsLicense(code, undefined), license, code)
    }
    assert.strictEqual(openverseLicense("by-sa"), "CC-BY-SA")
    assert.strictEqual(openverseLicense("pdm"), "PD")
  })

  it("refuses NC, ND, fair use, other and unknown licenses", () => {
    for (const code of ["cc-by-nc-2.0", "cc-by-nd-4.0", "cc-by-nc-sa-4.0", "cc-by-2.0-nc", "fair use", "gfdl", ""]) {
      assert.isUndefined(commonsLicense(code, undefined), code)
    }
    assert.isUndefined(commonsLicense("pd", "true"))
    for (const code of ["by-nc", "by-nd", "sampling+", "toString"]) {
      assert.isUndefined(openverseLicense(code), code)
    }
  })
})

describe("commonsFileName", () => {
  it("keeps only files hosted on Commons", () => {
    const base = "https://upload.wikimedia.org/wikipedia"
    assert.strictEqual(commonsFileName(`${base}/commons/a/a7/Borscht_served.jpg?utm=1`), "Borscht served.jpg")
    assert.strictEqual(commonsFileName(`${base}/commons/thumb/a/a7/B.jpg/330px-B.jpg`), "B.jpg")
    assert.strictEqual(commonsFileName("https://commons.wikimedia.org/wiki/File:%D0%91.jpg"), "Б.jpg")
    for (const address of [
      `${base}/en/a/a7/Fair_use.jpg`,
      `${base}/uk/a/a7/Fair_use.jpg`,
      "https://example.org/wikipedia/commons/a/a7/x.jpg",
      "http://upload.wikimedia.org/wikipedia/commons/a/a7/x.jpg",
      "not a url"
    ]) {
      assert.isUndefined(commonsFileName(address), address)
    }
  })
})

describe("PhotoSearch", () => {
  it.effect("merges every source with its credit, sending the User-Agent", () => {
    const { layer, requests } = setup()
    return Effect.gen(function* () {
      const result = yield* find()
      assert.deepStrictEqual(result.unavailable, [])
      assert.deepStrictEqual(names(result.candidates), ["Linked.jpg", "Search.jpg", "Borscht"])
      assert.deepStrictEqual(result.candidates[1]?.credit, {
        license: "CC-BY-SA",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Search.jpg",
        author: "Оля & Co"
      })
      assert.include(result.candidates[1]?.thumbnailUrl, "/500px-")
      assert.isTrue(requests.every((request) => request.userAgent === "test-agent"))
    }).pipe(Effect.provide(layer))
  })

  it.effect("skips TheMealDB without a key", () => {
    const { layer, requests } = setup({}, Option.none())
    return Effect.gen(function* () {
      const result = yield* find()
      assert.deepStrictEqual(result.unavailable, [])
      assert.isFalse(requests.some((request) => request.url.hostname === "www.themealdb.com"))
    }).pipe(Effect.provide(layer))
  })

  it.effect("drops fair-use Wikipedia files and candidates it cannot credit", () => {
    const { layer } = setup(
      {
        wikipedia: json({
          type: "standard",
          originalimage: { source: "https://upload.wikimedia.org/wikipedia/en/a/a7/Fair.jpg" }
        }),
        commonsSearch: json({
          query: {
            pages: [commonsPage("NoAuthor.jpg", "cc-by-4.0", ""), commonsPage("Nc.jpg", "cc-by-nc-4.0"), 7]
          }
        }),
        openverse: json({
          results: [
            { ...openverseImage, license: "by-nc" },
            { ...openverseImage, url: "https://elsewhere.example/a.jpg" }
          ]
        })
      },
      Option.none()
    )
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* find(), { candidates: [], unavailable: [] })
    }).pipe(Effect.provide(layer))
  })

  const sources = [
    ["wikipedia", "wikipedia"],
    ["commonsSearch", "wikimediaCommons"],
    ["theMealDb", "theMealDb"],
    ["openverse", "openverse"]
  ] as const

  for (const [key, source] of sources) {
    it.effect(`goes on without ${source} when its answer is malformed`, () => {
      const { layer } = setup({ [key]: { body: "<html>busy</html>" } })
      return Effect.gen(function* () {
        const result = yield* find()
        assert.deepStrictEqual(result.unavailable, [source])
        assert.isNotEmpty(result.candidates)
      }).pipe(Effect.provide(layer))
    })

    it.effect(`goes on without ${source} when it never answers`, () => {
      const { layer } = setup({ [key]: "hang" })
      return Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(find())
        yield* TestClock.adjust("1 minute")
        const result = yield* Fiber.join(fiber)
        assert.deepStrictEqual(result.unavailable, [source])
        assert.isNotEmpty(result.candidates)
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect("treats a MediaWiki error answered with status 200 as unavailable", () => {
    const { layer } = setup({ commonsSearch: json({ error: { code: "cirrussearch-too-busy-error" } }) })
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* find()).unavailable, ["wikimediaCommons"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("finds nothing, rather than failing, when Wikipedia has no such page", () => {
    const { layer } = setup({ wikipedia: { body: "{}", status: 404 } })
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* find()).unavailable, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("reads a picked photo from its source again", () => {
    const { layer } = setup({ openverse: json(openverseImage) })
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const commons = yield* photos.resolve({ _tag: "Commons", file: CommonsFile.make("Linked.jpg") })
      assert.strictEqual(Option.getOrThrow(commons).credit.license, "CC0")
      const openverse = yield* photos.resolve({
        _tag: "Openverse",
        imageId: OpenverseImageId.make(openverseImage.id)
      })
      assert.strictEqual(Option.getOrThrow(openverse).credit.license, "CC-BY")
    }).pipe(Effect.provide(layer))
  })

  it.effect("downloads only from the media hosts, after redirects too", () => {
    const { layer } = setup()
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const [candidate] = (yield* photos.find("Борщ")).candidates
      assert.isDefined(candidate)
      assert.strictEqual((yield* photos.download(candidate, 10)).length, 1)
      for (const imageUrl of ["https://elsewhere.example/a.jpg", "https://upload.wikimedia.org/redirected.jpg"]) {
        const error = yield* Effect.flip(photos.download({ ...candidate, imageUrl }, 10))
        assert.strictEqual(error._tag, "ForeignMediaHost")
      }
    }).pipe(Effect.provide(layer))
  })
})
