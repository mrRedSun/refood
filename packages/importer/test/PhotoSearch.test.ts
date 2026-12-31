import { assert, describe, it } from "@effect/vitest"
import { CommonsFile, OpenverseImageId, type PhotoRef, PhotoSourcePauses } from "@refood/domain"
import { Duration, Effect, Fiber, Layer, Logger, Option, Redacted } from "effect"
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
import { limitGroupOf, retryAfterOf } from "../src/SourceLimits.ts"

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

const isCommonsSearch = ({ url }: { readonly url: URL }) =>
  url.hostname === "commons.wikimedia.org" && url.searchParams.has("generator")

const json = (value: unknown): Answer => ({ body: JSON.stringify(value) })

/** MediaWiki reports a refusal as `error` with status 200, as Commons does when its search is busy. */
const refusal = (code: string): Answer => json({ error: { code, info: "Search is currently too busy." } })

/** One answer, or several given in turn with the last one for every later request. */
type InTurn = Answer | readonly Answer[]

interface Answers {
  readonly commonsSearch?: InTurn
  readonly commonsTitles?: InTurn
  readonly wikipedia?: InTurn
  readonly openverse?: InTurn
  readonly openverseToken?: InTurn
  readonly theMealDb?: InTurn
}

const goodSearch = json({ query: { pages: [commonsPage("Search.jpg", "cc-by-sa-4.0")] } })

/** A Wikipedia search answer: each article with the file that leads it, in search order. */
const articles = (...found: readonly (readonly [title: string, file: string])[]): Answer =>
  json({ query: { pages: found.map(([title, pageimage], at) => ({ title, index: at + 1, pageimage })) } })

const defaults: Required<Answers> = {
  commonsSearch: goodSearch,
  commonsTitles: json({ query: { pages: [commonsPage("Linked.jpg", "cc0", "")] } }),
  // Unless a test gives its own, the article is titled after whatever was searched for.
  wikipedia: articles(["Борщ", "Linked.jpg"]),
  openverse: json({ results: [openverseImage] }),
  openverseToken: json({ access_token: "invented-token", expires_in: 3600, token_type: "Bearer" }),
  theMealDb: json({
    meals: [{ strImageSource: "https://commons.wikimedia.org/wiki/File:Meal.jpg" }, { strImageSource: null }]
  })
}

const isList = (answer: InTurn): answer is readonly Answer[] => Array.isArray(answer)

const sourceOf = (url: URL): keyof Answers => {
  if (url.hostname === "commons.wikimedia.org") {
    return url.searchParams.has("titles") ? "commonsTitles" : "commonsSearch"
  }
  if (url.hostname.endsWith("wikipedia.org")) {
    return "wikipedia"
  }
  if (url.hostname === "api.openverse.org") {
    return url.pathname === "/v1/auth_tokens/token/" ? "openverseToken" : "openverse"
  }
  return "theMealDb"
}

/** How a media host answers one URL; any other URL is a three-byte JPEG. */
interface Media {
  readonly type?: string
  readonly location?: string
  readonly size?: number
  readonly status?: number
  readonly retryAfter?: string
}

const jpeg = new Uint8Array([0xff, 0xd8, 0xff])

const client = {
  clientId: Redacted.make("invented-client-id"),
  clientSecret: Redacted.make("invented-client-secret")
}

/** No pauses are kept for other processes, so each test starts with every source open. */
const noKeptPauses = Layer.succeed(PhotoSourcePauses, {
  read: Effect.sync(() => new Map<string, number>()),
  keep: () => Effect.void
})

const setup = (
  answers: Answers = {},
  theMealDbKey = Option.some(Redacted.make("test-key")),
  media: Readonly<Record<string, Media>> | "hang" = {},
  openverse: Option.Option<typeof client> = Option.none()
) => {
  const fetched: { readonly url: string; readonly userAgent: string | undefined }[] = []
  const requests: {
    readonly url: URL
    readonly userAgent: string | undefined
    readonly authorization: string | undefined
    readonly body: string
  }[] = []
  const asked = new Map<keyof Answers, number>()
  const http = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      requests.push({
        url,
        userAgent: request.headers["user-agent"],
        authorization: request.headers["authorization"],
        body: request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""
      })
      const source = sourceOf(url)
      const turn = asked.get(source) ?? 0
      asked.set(source, turn + 1)
      const given =
        answers[source] ??
        (source === "wikipedia" ? articles([url.searchParams.get("gsrsearch") ?? "", "Linked.jpg"]) : defaults[source])
      const answer = isList(given) ? (given[Math.min(turn, given.length - 1)] ?? "hang") : given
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
            location: answer.location,
            "retry-after": answer.retryAfter
          }
          return Effect.succeed<TransportResponse>({
            status: answer.status ?? (answer.location === undefined ? 200 : 302),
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
    Layer.provide([
      noKeptPauses,
      http,
      fetcher,
      Layer.succeed(PhotoSearchSettings, { userAgent: "test-agent", theMealDbKey, openverse })
    ])
  )
  return { layer, requests, fetched }
}

const find = (title = "Борщ") => Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.find({ title }))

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
      assert.deepStrictEqual(yield* find(), { candidates: [], unavailable: [], retryAfter: Duration.zero })
    }).pipe(Effect.provide(layer))
  })

  const unreliable = [
    ["wikipedia", "wikipedia"],
    ["commonsSearch", "wikimediaCommons"],
    ["theMealDb", "theMealDb"],
    ["openverse", "openverse"]
  ] as const

  for (const [key, source] of unreliable) {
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

  const commonsSearches = (requests: readonly { readonly url: URL }[]) => requests.filter(isCommonsSearch).length

  const temporary: readonly (readonly [string, Answer])[] = [
    ["a busy search", refusal("cirrussearch-too-busy-error")],
    ["replication lag", refusal("maxlag")],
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
      commonsSearch: [{ body: "", status: 503, headers: { "retry-after": "3" } }, goodSearch]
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

  it.effect("finds nothing, rather than failing, when Wikipedia's search finds no article", () => {
    const { layer } = setup({ wikipedia: json({ batchcomplete: true }) })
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
      const [candidate] = (yield* photos.find({ title: "Борщ" })).candidates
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

  for (const [name, ref, atOnce] of [
    ["three Wikimedia previews", commonsRef("Search.jpg"), 3],
    ["six previews of other hosts", openverseRef, 6]
  ] as const) {
    it.effect(`fetches ${name} at a time`, () => {
      const { layer, fetched } = setup({}, Option.none(), "hang")
      return Effect.gen(function* () {
        yield* find()
        const all = Effect.forEach(
          Array.from({ length: 10 }, () => preview(ref)),
          Effect.exit,
          { concurrency: "unbounded" }
        )
        const fiber = yield* Effect.forkChild(all)
        yield* TestClock.adjust("1 second")
        assert.strictEqual(fetched.length, atOnce)
        yield* Fiber.interrupt(fiber)
      }).pipe(Effect.provide(layer))
    })
  }
})

const isWikimedia = ({ url }: { readonly url: URL }) => limitGroupOf(url.hostname) === "wikimedia"
const toOpenverse = ({ url }: { readonly url: URL }) => url.hostname === "api.openverse.org"
const sources = (requests: readonly { readonly url: URL }[]) => requests.map(({ url }) => sourceOf(url)).toSorted()

describe("source limits", () => {
  it("counts every Wikimedia host together and others on their own", () => {
    for (const host of ["uk.wikipedia.org", "commons.wikimedia.org", "upload.wikimedia.org", "thumb.wikimedia.org"]) {
      assert.strictEqual(limitGroupOf(host), "wikimedia", host)
    }
    assert.strictEqual(limitGroupOf("api.openverse.org"), "api.openverse.org")
    assert.strictEqual(limitGroupOf("evilwikimedia.org"), "evilwikimedia.org")
  })

  it("reads Retry-After as seconds or as a date", () => {
    const now = Date.parse("2026-01-01T00:00:00Z")
    const millis = (header: string | undefined) => Duration.toMillis(retryAfterOf(header, now))
    assert.strictEqual(millis("120"), 120_000)
    assert.strictEqual(millis("Thu, 01 Jan 2026 00:01:00 GMT"), 60_000)
    assert.strictEqual(millis("Wed, 31 Dec 2025 00:00:00 GMT"), 0)
    assert.strictEqual(millis("soon"), 0)
    assert.strictEqual(millis(undefined), 0)
  })
})

describe("PhotoSearch request counts", () => {
  for (const [name, key] of [
    ["without TheMealDB", Option.none()],
    ["with TheMealDB", Option.some(Redacted.make("test-key"))]
  ] as const) {
    it.effect(`sends three requests to Wikimedia for a search ${name}`, () => {
      const { layer, requests } = setup({}, key)
      return Effect.gen(function* () {
        yield* find()
        assert.deepStrictEqual(sources(requests.filter(isWikimedia)), ["commonsSearch", "commonsTitles", "wikipedia"])
        const titles = requests.find(({ url }) => url.searchParams.has("titles"))?.url.searchParams.get("titles")
        assert.strictEqual(titles, Option.isSome(key) ? "File:Linked.jpg|File:Meal.jpg" : "File:Linked.jpg")
      }).pipe(Effect.provide(layer))
    })
  }

  it.effect("asks the Wikipedia of the text's script", () => {
    const { layer, requests } = setup()
    return Effect.gen(function* () {
      yield* find("Борщ")
      yield* find("Borscht")
      assert.deepStrictEqual(
        requests.filter(({ url }) => url.hostname.endsWith("wikipedia.org")).map(({ url }) => url.hostname),
        ["uk.wikipedia.org", "en.wikipedia.org"]
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("has at most three requests to Wikimedia under way, over all searches", () => {
    const { layer, requests } = setup({ wikipedia: "hang", commonsSearch: "hang" }, Option.none())
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.forEach(["a", "b", "c"], (dish) => find(dish), { concurrency: "unbounded" })
      )
      yield* TestClock.adjust("1 second")
      assert.strictEqual(requests.filter(isWikimedia).length, 3)
      yield* Fiber.interrupt(fiber)
    }).pipe(Effect.provide(layer))
  })
})

describe("PhotoSearch stored answers", () => {
  it.effect("answers an equal search for a day without a request, whatever its case and spaces", () => {
    const { layer, requests } = setup()
    return Effect.gen(function* () {
      const first = yield* find("Борщ")
      const count = requests.length
      yield* TestClock.adjust("23 hours")
      assert.deepStrictEqual(yield* find("  бОРЩ "), first)
      assert.strictEqual(requests.length, count)
      yield* TestClock.adjust("2 hours")
      yield* find("Борщ")
      assert.strictEqual(requests.length, count * 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("makes one set of requests for equal searches at the same time", () => {
    const { layer, requests } = setup()
    return Effect.gen(function* () {
      const [first, second] = yield* Effect.all([find("Борщ"), find("борщ")], { concurrency: 2 })
      assert.deepStrictEqual(first, second)
      assert.strictEqual(requests.length, 5)
    }).pipe(Effect.provide(layer))
  })

  it.effect("goes on for a waiting search when the one that started the requests leaves", () => {
    const { layer, requests } = setup(
      { commonsSearch: [{ body: "", status: 503, headers: { "retry-after": "2" } }, goodSearch] },
      Option.none()
    )
    return Effect.gen(function* () {
      const leaving = yield* Effect.forkChild(find())
      const staying = yield* Effect.forkChild(find())
      yield* TestClock.adjust("1 second")
      yield* Fiber.interrupt(leaving)
      yield* TestClock.adjust("1 minute")
      assert.deepStrictEqual((yield* Fiber.join(staying)).unavailable, [])
      assert.strictEqual(requests.filter(isCommonsSearch).length, 2)
    }).pipe(Effect.provide(layer))
  })

  const failing: readonly (readonly [keyof Answers, readonly (keyof Answers)[]])[] = [
    ["openverse", ["openverse"]],
    ["wikipedia", ["wikipedia", "commonsTitles"]],
    ["commonsTitles", ["commonsTitles"]],
    ["commonsSearch", ["commonsSearch"]]
  ]

  for (const [source, repeated] of failing) {
    it.effect(`asks only what failed again after ${source} did not answer`, () => {
      const good = defaults[source]
      const { layer, requests } = setup(
        { [source]: [{ body: "", status: 403 }, ...(isList(good) ? good : [good])] },
        Option.none()
      )
      return Effect.gen(function* () {
        assert.strictEqual((yield* find()).unavailable.length, 1)
        const count = requests.length
        assert.deepStrictEqual((yield* find()).unavailable, [])
        assert.deepStrictEqual(sources(requests.slice(count)), repeated.toSorted())
      }).pipe(Effect.provide(layer))
    })
  }
})

describe("PhotoSearch after a 429", () => {
  const refused = (retryAfter?: string): Answer => ({
    body: "",
    status: 429,
    ...(retryAfter === undefined ? {} : { headers: { "retry-after": retryAfter } })
  })

  const waits: readonly (readonly [string, string | undefined, number])[] = [
    ["seconds", "3600", 3600],
    ["a date", "Thu, 01 Jan 1970 00:10:00 GMT", 600],
    ["nothing", undefined, 5],
    ["less than the shortest pause", "1", 5]
  ]

  for (const [name, header, seconds] of waits) {
    it.effect(`leaves the source alone when Retry-After names ${name}, and still names it`, () => {
      const { layer, requests } = setup({ openverse: [refused(header), json({ results: [] })] }, Option.none())
      return Effect.gen(function* () {
        assert.deepStrictEqual((yield* find("apple")).unavailable, ["openverse"])
        yield* TestClock.adjust((seconds - 1) * 1000)
        assert.deepStrictEqual((yield* find("banana")).unavailable, ["openverse"])
        assert.strictEqual(requests.filter(toOpenverse).length, 1)
        yield* TestClock.adjust(1000)
        assert.deepStrictEqual((yield* find("banana")).unavailable, [])
        assert.strictEqual(requests.filter(toOpenverse).length, 2)
      }).pipe(Effect.provide(layer))
    })
  }

  const wikimediaRefusals: readonly (readonly [string, Answers])[] = [
    ["Wikipedia", { wikipedia: refused("60") }],
    ["the Commons search", { commonsSearch: refused("60") }],
    ["a rate limit answered with status 200", { commonsSearch: refusal("ratelimited") }]
  ]

  for (const [name, answers] of wikimediaRefusals) {
    it.effect(`asks no Wikimedia host after ${name} was refused, and does not retry`, () => {
      const { layer, requests } = setup(answers, Option.none())
      return Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(find("apple"))
        yield* TestClock.adjust("4 seconds")
        yield* Fiber.join(fiber)
        const count = requests.filter(isWikimedia).length
        assert.isAtMost(requests.filter(isCommonsSearch).length, 1)
        const later = yield* find("banana")
        assert.includeMembers([...later.unavailable], ["wikipedia", "wikimediaCommons"])
        assert.strictEqual(requests.filter(isWikimedia).length, count)
      }).pipe(Effect.provide(layer))
    })
  }

  const smallSearch = "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/a7/Search.jpg/500px-x.jpg"
  const searchPhoto: PhotoRef = { _tag: "Commons", file: CommonsFile.make("Search.jpg") }

  it.effect("pauses Wikimedia after a refused preview, for previews and searches", () => {
    const { layer, requests, fetched } = setup({}, Option.none(), {
      [smallSearch]: { status: 429, retryAfter: "60" }
    })
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      yield* photos.find({ title: "apple" })
      const count = requests.filter(isWikimedia).length
      for (const attempt of [1, 2]) {
        const error = yield* Effect.flip(photos.preview(searchPhoto, 100))
        assert.strictEqual(error._tag, "FetchFailed", attempt.toString())
      }
      assert.strictEqual(fetched.length, 1)
      assert.deepStrictEqual((yield* photos.find({ title: "banana" })).unavailable, ["wikipedia", "wikimediaCommons"])
      assert.strictEqual(requests.filter(isWikimedia).length, count)
      yield* TestClock.adjust("1 minute")
      assert.deepStrictEqual((yield* photos.find({ title: "banana" })).unavailable, [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("pauses the host that refused after a redirect, not the one asked first", () => {
    const flickr = "https://live.staticflickr.com/1/2_z.jpg"
    const { layer, fetched } = setup({}, Option.none(), {
      [openverseImage.thumbnail]: { location: flickr },
      [flickr]: { status: 429 }
    })
    const ref: PhotoRef = { _tag: "Openverse", imageId: OpenverseImageId.make(openverseImage.id) }
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      yield* photos.find({ title: "apple" })
      yield* Effect.flip(photos.preview(ref, 100))
      const again = yield* Effect.flip(photos.preview(ref, 100))
      assert.strictEqual(again._tag, "FetchRefused")
      assert.deepStrictEqual(
        fetched.map(({ url }) => url),
        [openverseImage.thumbnail, flickr, openverseImage.thumbnail]
      )
      assert.deepStrictEqual((yield* photos.find({ title: "banana" })).unavailable, [])
    }).pipe(Effect.provide(layer))
  })
})

describe("PhotoSearch with a registered Openverse client", () => {
  const registered = (answers: Answers = {}) => setup(answers, Option.none(), {}, Option.some(client))
  const tokens = (requests: readonly { readonly url: URL }[]) =>
    requests.filter(({ url }) => sourceOf(url) === "openverseToken").length
  const authorizations = (requests: readonly { readonly url: URL; readonly authorization: string | undefined }[]) =>
    requests.filter(({ url }) => sourceOf(url) === "openverse").map(({ authorization }) => authorization)

  it.effect("asks for one token, sends it with each search and renews it before it ends", () => {
    const { layer, requests } = registered()
    return Effect.gen(function* () {
      yield* find("apple")
      yield* find("banana")
      assert.strictEqual(tokens(requests), 1)
      assert.deepStrictEqual(authorizations(requests), ["Bearer invented-token", "Bearer invented-token"])
      const body = new URLSearchParams(requests.find(({ url }) => sourceOf(url) === "openverseToken")?.body)
      assert.strictEqual(body.get("grant_type"), "client_credentials")
      assert.strictEqual(body.get("client_secret"), "invented-client-secret")
      yield* TestClock.adjust("59 minutes")
      yield* find("c")
      assert.strictEqual(tokens(requests), 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("sends no token and asks for none without a client", () => {
    const { layer, requests } = setup({}, Option.none())
    return Effect.gen(function* () {
      yield* find()
      assert.strictEqual(tokens(requests), 0)
      assert.deepStrictEqual(authorizations(requests), [undefined])
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks for a new token after Openverse refuses the old one", () => {
    const { layer, requests } = registered({ openverse: [{ body: "", status: 401 }, json({ results: [] })] })
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* find("apple")).unavailable, ["openverse"])
      assert.deepStrictEqual((yield* find("apple")).unavailable, [])
      assert.strictEqual(tokens(requests), 2)
    }).pipe(Effect.provide(layer))
  })

  it.effect("names Openverse when it refuses the client, and logs neither id nor secret", () => {
    const logged: string[] = []
    const logger = Logger.layer([
      Logger.make((options) => {
        logged.push(Logger.formatJson.log(options))
      })
    ])
    const { layer, requests } = registered({ openverseToken: { body: "{}", status: 401 } })
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* find()).unavailable, ["openverse"])
      assert.deepStrictEqual(authorizations(requests), [])
      const text = logged.join("\n")
      assert.include(text, "status-401")
      assert.notInclude(text, "invented-client")
    }).pipe(Effect.provide(Layer.merge(layer, logger)))
  })
})
