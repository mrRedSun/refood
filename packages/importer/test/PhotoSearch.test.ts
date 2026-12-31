import { assert, describe, it } from "@effect/vitest"
import { CommonsFile, OpenverseImageId, type PhotoRef } from "@refood/domain"
import { Effect, Fiber, Layer, Logger, Option, Redacted } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import {
  BodyTooLarge,
  commonsFileName,
  commonsLicense,
  DnsResolver,
  GuardedFetch,
  HttpsTransport,
  openverseLicense,
  PhotoSearch,
  PhotoSearchSettings,
  type TransportResponse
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

/** What a fake source answers: a JSON body with a status and headers, or nothing at all. */
type Answer =
  { readonly body: string; readonly status?: number; readonly headers?: Readonly<Record<string, string>> } | "hang"

const json = (value: unknown): Answer => ({ body: JSON.stringify(value) })

/** MediaWiki reports a refusal as `error` with status 200, as Commons does when its search is busy. */
const refusal = (code: string): Answer => json({ error: { code, info: "Search is currently too busy." } })

interface Answers {
  /** Answered in turn, the last one for every later request. */
  readonly commonsSearch?: Answer | readonly Answer[]
  readonly commonsTitles?: Answer
  readonly wikipedia?: Answer
  readonly openverse?: Answer
  readonly theMealDb?: Answer
}

const goodSearch = json({ query: { pages: [commonsPage("Search.jpg", "cc-by-sa-4.0")] } })

const defaults: Required<Answers> = {
  commonsSearch: goodSearch,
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

const isList = (answer: Answer | readonly Answer[]): answer is readonly Answer[] => Array.isArray(answer)

/** `attempt` counts the searches Commons has had before this one. */
const answerFor = (url: URL, answers: Required<Answers>, attempt: number): Answer => {
  if (url.hostname === "commons.wikimedia.org") {
    if (url.searchParams.has("titles")) {
      return answers.commonsTitles
    }
    const search = answers.commonsSearch
    return isList(search) ? (search[Math.min(attempt, search.length - 1)] ?? "hang") : search
  }
  if (url.hostname.endsWith("wikipedia.org")) {
    return answers.wikipedia
  }
  return url.hostname === "api.openverse.org" ? answers.openverse : answers.theMealDb
}

/** How a media host answers one URL; any other URL is a three-byte JPEG. */
interface Media {
  readonly type?: string
  readonly location?: string
  readonly size?: number
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff])

const setup = (
  answers: Answers = {},
  theMealDbKey = Option.some(Redacted.make("test-key")),
  media: Readonly<Record<string, Media>> | "hang" = {}
) => {
  const fetched: { readonly url: string; readonly userAgent: string | undefined }[] = []
  const requests: { readonly url: URL; readonly userAgent: string | undefined }[] = []
  let searches = 0
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      requests.push({ url, userAgent: request.headers["user-agent"] })
      const answer = answerFor(url, { ...defaults, ...answers }, searches)
      if (url.hostname === "commons.wikimedia.org" && url.searchParams.has("generator")) {
        searches += 1
      }
      return answer === "hang"
        ? Effect.never
        : Effect.succeed(
            HttpClientResponse.fromWeb(
              request,
              new Response(answer.body, { status: answer.status ?? 200, headers: { ...answer.headers } })
            )
          )
    })
  )
  const fetcher = GuardedFetch.layer.pipe(
    Layer.provide([
      Layer.succeed(DnsResolver, { resolve: () => Effect.succeed([{ address: "93.184.215.14", family: 4 as const }]) }),
      Layer.succeed(HttpsTransport, {
        send: ({ url, headers }) => {
          fetched.push({ url: url.href, userAgent: headers["user-agent"] })
          if (media === "hang") {
            return Effect.never
          }
          const answer = media[url.href] ?? {}
          const replied: Readonly<Record<string, string | undefined>> = {
            "content-type": answer.type ?? "image/jpeg",
            location: answer.location
          }
          return Effect.succeed<TransportResponse>({
            status: answer.location === undefined ? 200 : 302,
            header: (name) => replied[name],
            readBody: (maxBytes) => {
              const body = answer.size === undefined ? jpeg : new Uint8Array(answer.size)
              return body.length > maxBytes ? Effect.fail(new BodyTooLarge()) : Effect.succeed(body)
            }
          })
        }
      })
    ])
  )
  const layer = PhotoSearch.layer.pipe(
    Layer.provide([http, fetcher, Layer.succeed(PhotoSearchSettings, { userAgent: "test-agent", theMealDbKey })])
  )
  return { layer, requests, fetched }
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

  /** The result of a search whose pauses between attempts are all waited out. */
  const findPatiently = Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(find())
    yield* TestClock.adjust("1 minute")
    return yield* Fiber.join(fiber)
  })

  const commonsSearches = (requests: readonly { readonly url: URL }[]) =>
    requests.filter(({ url }) => url.searchParams.has("generator")).length

  const temporary: readonly (readonly [string, Answer])[] = [
    ["a busy search", refusal("cirrussearch-too-busy-error")],
    ["replication lag", refusal("maxlag")],
    ["a rate limit answered with status 200", refusal("ratelimited")],
    ["status 429", { body: "", status: 429 }],
    ["status 503", { body: "", status: 503 }]
  ]

  for (const [name, answer] of temporary) {
    it.effect(`asks Commons again after ${name}`, () => {
      const { layer, requests } = setup({ commonsSearch: [answer, goodSearch] })
      return Effect.gen(function* () {
        const result = yield* findPatiently
        assert.deepStrictEqual(result.unavailable, [])
        assert.include(names(result.candidates), "Search.jpg")
        assert.strictEqual(commonsSearches(requests), 2)
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect("gives up on a search that stays busy after a few growing pauses, keeping the other sources", () => {
    const { layer, requests } = setup({ commonsSearch: refusal("cirrussearch-too-busy-error") })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(find())
      const seen: number[] = []
      for (const pause of [0, 300, 900, 2500, 10_000]) {
        yield* TestClock.adjust(pause)
        seen.push(commonsSearches(requests))
      }
      const result = yield* Fiber.join(fiber)
      assert.deepStrictEqual(seen, [1, 2, 3, 4, 4])
      assert.deepStrictEqual(result.unavailable, ["wikimediaCommons"])
      assert.deepStrictEqual(names(result.candidates), ["Linked.jpg", "Borscht"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("waits as long as Retry-After asks", () => {
    const { layer, requests } = setup({
      commonsSearch: [{ body: "", status: 429, headers: { "retry-after": "3" } }, goodSearch]
    })
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(find())
      yield* TestClock.adjust("2900 millis")
      assert.strictEqual(commonsSearches(requests), 1)
      yield* TestClock.adjust("200 millis")
      assert.deepStrictEqual((yield* Fiber.join(fiber)).unavailable, [])
    }).pipe(Effect.provide(layer))
  })

  const final: readonly (readonly [string, Answer])[] = [
    ["another MediaWiki error", refusal("badvalue")],
    ["status 403", { body: "", status: 403 }],
    ["a wait longer than the source's time", { body: "", status: 503, headers: { "retry-after": "120" } }]
  ]

  for (const [name, answer] of final) {
    it.effect(`does not ask again after ${name}`, () => {
      const { layer, requests } = setup({ commonsSearch: answer })
      return Effect.gen(function* () {
        const result = yield* findPatiently
        assert.deepStrictEqual(result.unavailable, ["wikimediaCommons"])
        assert.strictEqual(commonsSearches(requests), 1)
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect("logs why a source did not answer as a code, without the search or a URL", () => {
    const logged: string[] = []
    const logger = Logger.layer([
      Logger.make((options) => {
        logged.push(Logger.formatJson.log(options))
      })
    ])
    const { layer } = setup({ commonsSearch: refusal("cirrussearch-too-busy-error") })
    return Effect.gen(function* () {
      yield* findPatiently
      const text = logged.join("\n")
      assert.include(text, '"reason":"cirrussearch-too-busy-error"')
      assert.notInclude(text, "Борщ")
      assert.notInclude(text, "https:")
    }).pipe(Effect.provide(Layer.merge(layer, logger)))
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
    const { layer, fetched } = setup({}, Option.none(), {
      "https://upload.wikimedia.org/redirected.jpg": { location: "https://elsewhere.example/x.jpg" }
    })
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const [candidate] = (yield* photos.find("Борщ")).candidates
      assert.isDefined(candidate)
      assert.deepStrictEqual(yield* photos.download(candidate, 10), jpeg)
      for (const imageUrl of [
        "https://elsewhere.example/a.jpg",
        // Openverse serves previews; a photo to keep is never taken from it.
        "https://api.openverse.org/v1/images/x/thumb/",
        "https://upload.wikimedia.org/redirected.jpg"
      ]) {
        const error = yield* Effect.flip(photos.download({ ...candidate, imageUrl }, 10))
        assert.strictEqual(error._tag, "FetchRefused", imageUrl)
      }
      assert.isFalse(fetched.some(({ url }) => url.startsWith("https://elsewhere.example")))
    }).pipe(Effect.provide(layer))
  })
})

describe("PhotoSearch previews", () => {
  const commonsRef = (name: string): PhotoRef => ({ _tag: "Commons", file: CommonsFile.make(name) })
  const openverseRef: PhotoRef = { _tag: "Openverse", imageId: OpenverseImageId.make(openverseImage.id) }
  const smallSearch = "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/Search.jpg/500px-x.jpg"
  const openverseThumbnail = openverseImage.thumbnail

  const preview = (ref: PhotoRef, maxBytes = 100) =>
    Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.preview(ref, maxBytes))

  it.effect("fetches the small rendition of a photo just found, without asking its source again", () => {
    const { layer, requests, fetched } = setup()
    return Effect.gen(function* () {
      yield* find()
      const asked = requests.length
      assert.deepStrictEqual(yield* preview(commonsRef("Search.jpg")), Option.some(jpeg))
      assert.deepStrictEqual(yield* preview(openverseRef), Option.some(jpeg))
      assert.strictEqual(requests.length, asked)
      assert.deepStrictEqual(fetched, [
        { url: smallSearch, userAgent: "test-agent" },
        { url: openverseThumbnail, userAgent: "test-agent" }
      ])
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks the source once for a photo it no longer remembers, however many ask", () => {
    const { layer, requests } = setup()
    return Effect.gen(function* () {
      yield* find()
      yield* TestClock.adjust("11 minutes")
      const asked = requests.length
      const again = preview(commonsRef("Linked.jpg"))
      const both = yield* Effect.all([again, again], { concurrency: 2 })
      assert.deepStrictEqual(both, [Option.some(jpeg), Option.some(jpeg)])
      assert.strictEqual(requests.length, asked + 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("has none for a reference its source does not know, and fetches nothing", () => {
    const { layer, fetched } = setup({ commonsTitles: json({}) })
    return Effect.gen(function* () {
      assert.deepStrictEqual(yield* preview(commonsRef("Gone.jpg")), Option.none())
      assert.deepStrictEqual(fetched, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks again after a source that did not answer", () => {
    const { layer } = setup({ commonsSearch: goodSearch, openverse: { body: "", status: 503 } })
    return Effect.gen(function* () {
      const first = yield* Effect.flip(preview(openverseRef))
      const second = yield* Effect.flip(preview(openverseRef))
      assert.deepStrictEqual([first._tag, second._tag], ["SourceUnavailable", "SourceUnavailable"])
    }).pipe(Effect.provide(layer))
  })

  const refusals: readonly (readonly [string, Media, string])[] = [
    ["a redirect to another host", { location: "https://elsewhere.example/x.jpg" }, "FetchRefused"],
    ["something that is not an image", { type: "text/html" }, "FetchRefused"],
    ["more bytes than allowed", { size: 101 }, "FetchTooLarge"]
  ]

  for (const [name, media, tag] of refusals) {
    it.effect(`refuses ${name}`, () => {
      const { layer, fetched } = setup({}, Option.none(), { [smallSearch]: media })
      return Effect.gen(function* () {
        yield* find()
        assert.strictEqual((yield* Effect.flip(preview(commonsRef("Search.jpg"))))._tag, tag)
        assert.isFalse(fetched.some(({ url }) => url.startsWith("https://elsewhere.example")))
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect("follows Openverse's preview to the photo's media host", () => {
    const { layer } = setup({}, Option.none(), {
      [openverseThumbnail]: { location: "https://live.staticflickr.com/1/2_z.jpg" }
    })
    return Effect.gen(function* () {
      yield* find()
      assert.deepStrictEqual(yield* preview(openverseRef), Option.some(jpeg))
    }).pipe(Effect.provide(layer))
  })

  it.effect("fetches a few previews at a time", () => {
    const { layer, fetched } = setup({}, Option.none(), "hang")
    return Effect.gen(function* () {
      yield* find()
      const all = Effect.forEach(
        Array.from({ length: 10 }, () => preview(commonsRef("Search.jpg"))),
        Effect.exit,
        { concurrency: "unbounded" }
      )
      const fiber = yield* Effect.forkChild(all)
      yield* TestClock.adjust("1 second")
      assert.strictEqual(fetched.length, 6)
      yield* Fiber.interrupt(fiber)
    }).pipe(Effect.provide(layer))
  })
})
