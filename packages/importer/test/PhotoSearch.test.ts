import { assert, describe, it } from "@effect/vitest"
import {
  CommonsFile,
  type Dish,
  fittingPhotos,
  OpenverseImageId,
  type PhotoRef,
  PhotoSourceAnswers,
  PhotoSourcePauses,
  PixabayPhotoId
} from "@refood/domain"
import { Duration, Effect, Fiber, Layer, Logger, Option, Redacted, Tracer } from "effect"
import { FetchHttpClient, HttpClient, HttpClientError, HttpClientResponse } from "effect/http"
import { TestClock } from "effect/testing"
import { inspect } from "node:util"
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
  photoSourceTimeout,
  type PhotoUse,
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
  | { readonly body: string; readonly status?: number; readonly headers?: Readonly<Record<string, string>> }
  | "hang"
  | "broken"

const isCommonsSearch = ({ url }: { readonly url: URL }) =>
  url.hostname === "commons.wikimedia.org" && url.searchParams.has("generator")

const json = (value: unknown): Answer => ({ body: JSON.stringify(value) })

/** MediaWiki reports a refusal as `error` with status 200, as Commons does when its search is busy. */
const refusal = (code: string): Answer => json({ error: { code, info: "Search is currently too busy." } })

/**
 * One answer, several given in turn with the last one for every later request, or one chosen by
 * what the request asks for.
 */
type InTurn = Answer | readonly Answer[] | ((url: URL) => Answer)

interface Answers {
  readonly commonsSearch?: InTurn
  readonly commonsTitles?: InTurn
  readonly wikipedia?: InTurn
  readonly openverse?: InTurn
  readonly openverseToken?: InTurn
  readonly theMealDb?: InTurn
  readonly pixabaySearch?: InTurn
  readonly pixabayPhoto?: InTurn
}

const goodSearch = json({ query: { pages: [commonsPage("Search.jpg", "cc-by-sa-4.0")] } })

/** A Wikipedia search answer: each article with the file that leads it, in search order. */
const articles = (...found: readonly (readonly [title: string, file: string])[]): Answer =>
  json({ query: { pages: found.map(([title, pageimage], at) => ({ title, index: at + 1, pageimage })) } })

/** A photo as Pixabay answers it, with the fields its documentation does not list; no heading with null. */
const pixabayPhoto = (id: number, heading: string | null, extra: Readonly<Record<string, unknown>> = {}) => ({
  id,
  pageURL: `https://pixabay.com/photos/invented-${id.toString()}/`,
  type: "photo",
  tags: "soup, food",
  previewURL: `https://cdn.pixabay.com/photo/${id.toString()}_150.jpg`,
  webformatURL: `https://pixabay.com/get/web-${id.toString()}-1_640.jpg`,
  largeImageURL: `https://pixabay.com/get/large-${id.toString()}-1_1280.jpg`,
  imageWidth: 4000,
  imageHeight: 3000,
  user_id: 7,
  user: "Invented Photographer",
  ...(heading === null ? {} : { heading }),
  description: "An invented description",
  isAiGenerated: false,
  isLowQuality: false,
  ...extra
})

const pixabayFound = (...hits: readonly unknown[]): Answer => json({ total: hits.length, totalHits: hits.length, hits })

const defaults: Readonly<Record<keyof Answers, Answer | readonly Answer[]>> = {
  commonsSearch: goodSearch,
  commonsTitles: json({ query: { pages: [commonsPage("Linked.jpg", "cc0", "")] } }),
  // Unless a test gives its own, the article is titled after whatever was searched for.
  wikipedia: articles(["Борщ", "Linked.jpg"]),
  openverse: json({ results: [openverseImage] }),
  openverseToken: json({ access_token: "invented-token", expires_in: 3600, token_type: "Bearer" }),
  theMealDb: json({
    meals: [{ strImageSource: "https://commons.wikimedia.org/wiki/File:Meal.jpg" }, { strImageSource: null }]
  }),
  pixabaySearch: pixabayFound(pixabayPhoto(11, "Bowl of borscht Photo")),
  pixabayPhoto: pixabayFound(pixabayPhoto(11, "Bowl of borscht Photo"))
}

const isList = (answer: Answer | readonly Answer[]): answer is readonly Answer[] => Array.isArray(answer)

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
  if (url.hostname === "pixabay.com") {
    return url.searchParams.has("id") ? "pixabayPhoto" : "pixabaySearch"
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

/** Kept answers as Postgres keeps them, for the processes that share one store. */
const memoryAnswers = () => {
  const kept = new Map<string, { readonly answer: string; readonly until: number }>()
  const layer = Layer.succeed(PhotoSourceAnswers, {
    read: (request, now) =>
      Effect.sync(() =>
        Option.map(
          Option.filter(Option.fromUndefinedOr(kept.get(request)), ({ until }) => until > now),
          ({ answer }) => answer
        )
      ),
    keep: (request, answer, until) =>
      Effect.sync(() => {
        kept.set(request, { answer, until })
      })
  })
  return { kept, layer }
}

const setup = (
  answers: Answers = {},
  theMealDbKey = Option.some(Redacted.make("test-key")),
  media: Readonly<Record<string, Media>> | "hang" = {},
  openverse: Option.Option<typeof client> = Option.none(),
  pixabayKey: Option.Option<Redacted.Redacted> = Option.none(),
  store = memoryAnswers()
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
      const chosen = typeof given === "function" ? given(url) : given
      const answer = isList(chosen) ? (chosen[Math.min(turn, chosen.length - 1)] ?? "hang") : chosen
      if (answer === "broken") {
        return Effect.fail(
          new HttpClientError.HttpClientError({ reason: new HttpClientError.TransportError({ request }) })
        )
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
      store.layer,
      http,
      fetcher,
      Layer.succeed(PhotoSearchSettings, { userAgent: "test-agent", theMealDbKey, openverse, pixabayKey })
    ])
  )
  return { layer, requests, fetched }
}

const find = (title = "Борщ") =>
  Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.find({ title }, "picker"))

const titlesOf = (candidates: readonly { readonly title: string }[]) => candidates.map((candidate) => candidate.title)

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
      assert.deepStrictEqual(titlesOf(result.candidates), ["Linked.jpg", "Search.jpg", "Borscht"])
      assert.deepStrictEqual(result.candidates[1]?.credit, {
        license: "CC-BY-SA",
        sourceUrl: "https://commons.wikimedia.org/wiki/File:Search.jpg",
        author: "Оля & Co"
      })
      assert.include(result.candidates[1]?.thumbnailUrl, "/500px-")
      assert.isTrue(requests.every((request) => request.userAgent === "test-agent"))
      const openverse = requests.find(({ url }) => url.hostname === "api.openverse.org")
      assert.strictEqual(openverse?.url.searchParams.get("excluded_source"), "wikimedia")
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
      assert.deepStrictEqual(yield* find(), {
        candidates: [],
        fitting: [],
        unavailable: [],
        englishOnly: [],
        retryAfter: Duration.zero
      })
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
        assert.include(titlesOf(result.candidates), "Search.jpg")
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
      assert.deepStrictEqual(titlesOf(result.candidates), ["Linked.jpg", "Borscht"])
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
      const [candidate] = (yield* photos.find({ title: "Борщ" }, "picker")).candidates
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
      yield* photos.find({ title: "apple" }, "picker")
      const count = requests.filter(isWikimedia).length
      for (const attempt of [1, 2]) {
        const error = yield* Effect.flip(photos.preview(searchPhoto, 100))
        assert.strictEqual(error._tag, "FetchFailed", attempt.toString())
      }
      assert.strictEqual(fetched.length, 1)
      assert.deepStrictEqual((yield* photos.find({ title: "banana" }, "picker")).unavailable, [
        "wikipedia",
        "wikimediaCommons"
      ])
      assert.strictEqual(requests.filter(isWikimedia).length, count)
      yield* TestClock.adjust("1 minute")
      assert.deepStrictEqual((yield* photos.find({ title: "banana" }, "picker")).unavailable, [])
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
      yield* photos.find({ title: "apple" }, "picker")
      yield* Effect.flip(photos.preview(ref, 100))
      const again = yield* Effect.flip(photos.preview(ref, 100))
      assert.strictEqual(again._tag, "FetchRefused")
      assert.deepStrictEqual(
        fetched.map(({ url }) => url),
        [openverseImage.thumbnail, flickr, openverseImage.thumbnail]
      )
      assert.deepStrictEqual((yield* photos.find({ title: "banana" }, "picker")).unavailable, [])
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

describe("PhotoSearch with a Pixabay key", () => {
  const key = "invented-pixabay-key"
  const withPixabay = (answers: Answers = {}, media: Readonly<Record<string, Media>> = {}, store = memoryAnswers()) =>
    setup(answers, Option.none(), media, Option.none(), Option.some(Redacted.make(key)), store)
  const ref = (id: number): PhotoRef => ({ _tag: "Pixabay", photoId: PixabayPhotoId.make(id) })
  const borscht = { title: "Борщ", en: "borscht" }
  const findDish = (dish: Dish, use: PhotoUse = "picker") =>
    Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.find(dish, use))
  const pixabayRequests = (requests: readonly { readonly url: URL }[]) =>
    requests.filter((request) => request.url.hostname === "pixabay.com")
  const idsOf = (candidates: readonly { readonly ref: PhotoRef }[]) =>
    candidates.flatMap((candidate) => (candidate.ref._tag === "Pixabay" ? [candidate.ref.photoId] : []))
  /** Wikipedia leads to no file, so no source before Pixabay has a fitting photo. */
  const nothingBefore: Answers = { wikipedia: json({}) }
  const web = (id: number, version = 1) => `https://pixabay.com/get/web-${id.toString()}-${version.toString()}_640.jpg`
  const large = (id: number, version = 1) =>
    `https://pixabay.com/get/large-${id.toString()}-${version.toString()}_1280.jpg`
  const renewed = (id: number, version: number): Answer =>
    pixabayFound({
      ...pixabayPhoto(id, "Borscht Photo"),
      webformatURL: web(id, version),
      largeImageURL: large(id, version)
    })

  it.effect("sends Pixabay nothing without a key, and has no Pixabay photo to read", () => {
    const { layer, requests } = setup(nothingBefore)
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      for (const use of ["picker", "suggestion", "retry"] as const) {
        assert.deepStrictEqual((yield* photos.find(borscht, use)).unavailable, [])
      }
      assert.isTrue(Option.isNone(yield* photos.resolve(ref(11))))
      assert.isTrue(Option.isNone(yield* photos.preview(ref(11), 1000)))
      assert.deepStrictEqual(pixabayRequests(requests), [])
    }).pipe(Effect.provide(layer))
  })

  it.effect("searches food photos by the English name, with the key to pixabay.com only", () => {
    const { layer, requests } = withPixabay()
    return Effect.gen(function* () {
      const { candidates } = yield* findDish(borscht)
      const [search, ...more] = pixabayRequests(requests)
      assert.deepStrictEqual(more, [])
      assert.strictEqual(`${search?.url.origin ?? ""}${search?.url.pathname ?? ""}`, "https://pixabay.com/api/")
      assert.deepStrictEqual(Object.fromEntries(search?.url.searchParams ?? []), {
        key,
        image_type: "photo",
        safesearch: "true",
        q: "borscht",
        category: "food",
        per_page: "30"
      })
      for (const request of requests) {
        assert.strictEqual(request.url.href.includes(key), request.url.hostname === "pixabay.com")
      }
      assert.deepStrictEqual(
        candidates.find((candidate) => candidate.ref._tag === "Pixabay"),
        {
          ref: ref(11),
          title: "Bowl of borscht",
          thumbnailUrl: web(11),
          imageUrl: large(11),
          credit: {
            license: "Pixabay",
            sourceUrl: "https://pixabay.com/photos/invented-11/",
            author: "Invented Photographer"
          }
        }
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("sends no name that is only in Ukrainian, and cuts a long search to what Pixabay takes", () => {
    const { layer, requests } = withPixabay()
    return Effect.gen(function* () {
      const skipped = yield* findDish({ title: "Борщ" })
      assert.deepStrictEqual([skipped.unavailable, skipped.englishOnly], [[], ["pixabay"]])
      assert.deepStrictEqual(pixabayRequests(requests), [])
      yield* findDish({ title: "soup ".repeat(40) })
      assert.strictEqual(pixabayRequests(requests)[0]?.url.searchParams.get("q")?.length, 100)
    }).pipe(Effect.provide(layer))
  })

  const salmon = { title: "Лосось", en: "lemon baked salmon with potatoes" }
  const asked = (requests: readonly { readonly url: URL }[]) =>
    pixabayRequests(requests).map(({ url }) => url.searchParams.get("q"))

  it.effect("asks for the core of a dish's name, once, on every way a suggestion or picker takes", () => {
    const { layer, requests } = withPixabay({
      ...nothingBefore,
      pixabaySearch: pixabayFound(
        pixabayPhoto(1, "Grilled salmon fillet with salad Photo"),
        pixabayPhoto(2, "Baked salmon with lemon and dill Photo")
      )
    })
    return Effect.gen(function* () {
      const suggested = yield* findDish(salmon, "suggestion")
      for (const use of ["retry", "picker"] as const) {
        assert.deepStrictEqual(idsOf((yield* findDish(salmon, use)).candidates), idsOf(suggested.candidates))
      }
      assert.deepStrictEqual(asked(requests), ["lemon baked salmon"])
      assert.deepStrictEqual(idsOf(fittingPhotos(salmon, suggested.candidates)), [PixabayPhotoId.make(2)])
      // The other sources are asked by the whole name.
      const commons = requests.find(isCommonsSearch)
      assert.strictEqual(commons?.url.searchParams.get("gsrsearch"), `filetype:bitmap ${salmon.en}`)
    }).pipe(Effect.provide(layer))
  })

  it.effect("sends a Member's own words as they are", () => {
    const { layer, requests } = withPixabay()
    return Effect.gen(function* () {
      yield* findDish({ title: "garlic shrimp with rice" }, "words")
      assert.deepStrictEqual(asked(requests), ["garlic shrimp with rice"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("puts fitting photos before Openverse and every other after it, wide ones first", () => {
    const { layer } = withPixabay({
      pixabaySearch: pixabayFound(
        pixabayPhoto(1, "Wooden table Photo"),
        pixabayPhoto(2, "Borscht in a pot Photo", { imageWidth: 3000, imageHeight: 4000 }),
        pixabayPhoto(3, "Borscht with sour cream Photo", { imageWidth: 3000, imageHeight: 3000 })
      )
    })
    return Effect.gen(function* () {
      const { candidates } = yield* findDish(borscht)
      assert.deepStrictEqual(titlesOf(candidates), [
        "Linked.jpg",
        "Search.jpg",
        "Borscht with sour cream",
        "Borscht in a pot",
        "Borscht",
        "Wooden table"
      ])
      assert.notInclude(titlesOf(fittingPhotos(borscht, candidates)), "Wooden table")
    }).pipe(Effect.provide(layer))
  })

  it.effect("never offers an AI-made, low-quality or drawn one, and only offers one with no heading", () => {
    const { layer } = withPixabay({
      ...nothingBefore,
      pixabaySearch: pixabayFound(
        pixabayPhoto(1, "Borscht Photo", { isAiGenerated: true }),
        pixabayPhoto(2, "Borscht Photo", { isLowQuality: true }),
        pixabayPhoto(3, "Borscht Illustration"),
        pixabayPhoto(4, "Borscht", { type: "illustration" }),
        pixabayPhoto(5, null),
        pixabayPhoto(6, "Borscht Photo")
      )
    })
    return Effect.gen(function* () {
      const { candidates } = yield* findDish(borscht, "suggestion")
      assert.deepStrictEqual(idsOf(candidates), [PixabayPhotoId.make(6), PixabayPhotoId.make(5)])
      assert.deepStrictEqual(idsOf(fittingPhotos(borscht, candidates)), [PixabayPhotoId.make(6)])
    }).pipe(Effect.provide(layer))
  })

  it.effect("drops a photo without a photographer, a Pixabay page or a Pixabay image", () => {
    const good = pixabayPhoto(1, "Borscht Photo")
    const { layer } = withPixabay({
      pixabaySearch: pixabayFound(
        { ...good, id: 2, user: " " },
        { ...good, id: 3, pageURL: "https://elsewhere.example/photos/3/" },
        { ...good, id: 4, largeImageURL: "https://live.staticflickr.com/4.jpg" },
        { ...good, id: 5, webformatURL: "http://pixabay.com/get/5.jpg" },
        { ...good, id: -6 },
        "odd",
        good
      )
    })
    return Effect.gen(function* () {
      assert.deepStrictEqual(idsOf((yield* findDish(borscht)).candidates), [PixabayPhotoId.make(1)])
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks Pixabay for a suggestion only when the sources before it have no fitting photo", () => {
    const fitting = withPixabay()
    const none = withPixabay(nothingBefore)
    return Effect.gen(function* () {
      const skipped = yield* findDish(borscht, "suggestion").pipe(Effect.provide(fitting.layer))
      assert.deepStrictEqual(idsOf(skipped.candidates), [])
      assert.deepStrictEqual(pixabayRequests(fitting.requests), [])
      const asked = yield* findDish(borscht, "suggestion").pipe(Effect.provide(none.layer))
      assert.deepStrictEqual(idsOf(asked.candidates), [PixabayPhotoId.make(11)])
      assert.strictEqual(pixabayRequests(none.requests).length, 1)
    })
  })

  it.effect("sends nothing on a later try, which reads only what was answered before", () => {
    const { layer, requests } = withPixabay(nothingBefore)
    return Effect.gen(function* () {
      assert.deepStrictEqual(idsOf((yield* findDish(borscht, "retry")).candidates), [])
      assert.deepStrictEqual(pixabayRequests(requests), [])
      yield* findDish(borscht, "suggestion")
      assert.deepStrictEqual(idsOf((yield* findDish(borscht, "retry")).candidates), [PixabayPhotoId.make(11)])
      assert.strictEqual(pixabayRequests(requests).length, 1)
    }).pipe(Effect.provide(layer))
  })

  it.effect("keeps a search for a day, for another process and after a restart", () => {
    const store = memoryAnswers()
    const first = withPixabay({}, {}, store)
    const second = withPixabay({}, {}, store)
    return Effect.gen(function* () {
      const found = yield* findDish(borscht).pipe(Effect.provide(first.layer))
      yield* TestClock.adjust("23 hours")
      const again = yield* findDish({ title: "Borscht", en: " BORSCHT " }).pipe(Effect.provide(second.layer))
      assert.deepStrictEqual(idsOf(again.candidates), idsOf(found.candidates))
      assert.deepStrictEqual(pixabayRequests(second.requests), [])
      yield* TestClock.adjust("2 hours")
      yield* findDish(borscht).pipe(Effect.provide(withPixabay({}, {}, store).layer))
      const third = withPixabay({}, {}, store)
      yield* findDish(borscht).pipe(Effect.provide(third.layer))
      assert.deepStrictEqual(pixabayRequests(third.requests), [])
      assert.notInclude(inspect(store.kept, { depth: 20 }), key)
      assert.notInclude(inspect(store.kept, { depth: 20 }), "borscht&")
    })
  })

  it.effect("keeps a photo read by id for a day, and one Pixabay no longer has", () => {
    const store = memoryAnswers()
    const first = withPixabay({ pixabayPhoto: [renewed(11, 1), pixabayFound()] }, {}, store)
    const second = withPixabay({}, {}, store)
    return Effect.gen(function* () {
      const read = (id: number) => Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.resolve(ref(id)))
      assert.isTrue(Option.isSome(yield* read(11).pipe(Effect.provide(first.layer))))
      assert.isTrue(Option.isNone(yield* read(12).pipe(Effect.provide(first.layer))))
      assert.deepStrictEqual(Object.fromEntries(pixabayRequests(first.requests)[0]?.url.searchParams ?? []), {
        key,
        image_type: "photo",
        safesearch: "true",
        id: "11"
      })
      assert.isTrue(Option.isSome(yield* read(11).pipe(Effect.provide(second.layer))))
      assert.isTrue(Option.isNone(yield* read(12).pipe(Effect.provide(second.layer))))
      assert.deepStrictEqual(pixabayRequests(second.requests), [])
    })
  })

  it.effect("reads a photo again once when its kept address stops working", () => {
    const store = memoryAnswers()
    const { layer, requests, fetched } = withPixabay(
      { pixabayPhoto: [renewed(11, 1), renewed(11, 2)] },
      { [large(11, 1)]: { status: 400 }, [web(11, 1)]: { status: 403 } },
      store
    )
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const old = yield* Effect.flatMap(photos.resolve(ref(11)), Effect.fromOption)
      assert.deepStrictEqual(yield* photos.download(old, 1000), jpeg)
      assert.deepStrictEqual(yield* photos.download(old, 1000), jpeg)
      assert.strictEqual(pixabayRequests(requests).length, 2)
      assert.deepStrictEqual(
        fetched.map(({ url }) => url),
        [large(11, 1), large(11, 2), large(11, 1), large(11, 2)]
      )
      // The new answer is the one kept from now on.
      const now = yield* Effect.flatMap(photos.resolve(ref(11)), Effect.fromOption)
      assert.strictEqual(now.imageUrl, large(11, 2))
    }).pipe(Effect.provide(layer))
  })

  it.effect("previews and downloads from Pixabay's two hosts only, after redirects too", () => {
    const { layer, fetched } = withPixabay(
      {},
      {
        [web(11)]: { location: "https://cdn.pixabay.com/photo/11_640.jpg" },
        [large(11)]: { location: "https://live.staticflickr.com/1.jpg" }
      }
    )
    return Effect.gen(function* () {
      const photos = yield* PhotoSearch
      const found = yield* Effect.flatMap(photos.resolve(ref(11)), Effect.fromOption)
      assert.isTrue(Option.isSome(yield* photos.preview(ref(11), 1000)))
      const refused = yield* Effect.flip(photos.download(found, 1000))
      assert.strictEqual(refused._tag, "FetchRefused")
      assert.deepStrictEqual(
        fetched.map(({ url }) => new URL(url).hostname),
        ["pixabay.com", "cdn.pixabay.com", "pixabay.com"]
      )
    }).pipe(Effect.provide(layer))
  })

  const failures: readonly (readonly [string, Answer, string])[] = [
    ["is down", { body: "", status: 500 }, "status-500"],
    ["refuses the key", { body: "[ERROR 400] Invalid or missing API key", status: 400 }, "status-400"],
    ["is over its limit", { body: "API rate limit exceeded", status: 429 }, "status-429"],
    ["redirects", { body: "", status: 302, headers: { location: "https://elsewhere.example/" } }, "status-302"],
    ["answers nonsense", { body: "<html>" }, "unreadable"],
    ["never answers", "hang", "timeout"]
  ]

  for (const [name, answer, reason] of failures) {
    it.effect(`goes on without Pixabay when it ${name}, logging a code only and keeping nothing`, () => {
      const logged: string[] = []
      const logger = Logger.layer([
        Logger.make((options) => {
          logged.push(Logger.formatJson.log(options))
        })
      ])
      const store = memoryAnswers()
      const { layer } = withPixabay({ pixabaySearch: answer }, {}, store)
      return Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(findDish(borscht))
        yield* TestClock.adjust("1 minute")
        const result = yield* Fiber.join(fiber)
        assert.deepStrictEqual(result.unavailable, ["pixabay"])
        assert.isNotEmpty(result.candidates)
        assert.include(logged.join("\n"), `"reason":"${reason}"`)
        assert.notInclude(logged.join("\n"), key)
        assert.strictEqual(store.kept.size, 0)
      }).pipe(Effect.provide(Layer.merge(layer, logger)))
    })
  }

  it.effect("waits after a 429 as long as X-RateLimit-Reset says", () => {
    const { layer, requests } = withPixabay({
      pixabaySearch: [{ body: "", status: 429, headers: { "x-ratelimit-reset": "40" } }, pixabayFound()]
    })
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* findDish(borscht)).unavailable, ["pixabay"])
      yield* TestClock.adjust("39 seconds")
      assert.deepStrictEqual((yield* findDish({ title: "x", en: "soup" })).unavailable, ["pixabay"])
      assert.strictEqual(pixabayRequests(requests).length, 1)
      yield* TestClock.adjust("1 second")
      assert.deepStrictEqual((yield* findDish({ title: "x", en: "soup" })).unavailable, [])
      assert.strictEqual(pixabayRequests(requests).length, 2)
    }).pipe(Effect.provide(layer))
  })

  /** What the real fetch client does with a Pixabay request, with every other source finding nothing. */
  const behaviours: readonly (readonly [string, (url: string, signal: AbortSignal) => Promise<Response>])[] = [
    ["fails, naming the address", (url) => Promise.reject(new TypeError(`fetch failed: ${url}`))],
    [
      "never answers",
      (url, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            reject(new Error(`aborted: ${url}`))
          })
        })
    ],
    ["redirects to the same address", (url) => Promise.resolve(Response.redirect(url, 302))]
  ]

  for (const [name, behave] of behaviours) {
    it.effect(`keeps the key out of every span, log and error when a request ${name}`, () => {
      const sent: (readonly [url: string, redirect: RequestInit["redirect"]])[] = []
      const fetch = Layer.succeed(FetchHttpClient.Fetch, (input: unknown, init?: RequestInit) => {
        const url = String(input)
        if (new URL(url).hostname !== "pixabay.com") {
          return Promise.resolve(new Response("{}", { status: 200 }))
        }
        sent.push([url, init?.redirect])
        return behave(url, init?.signal ?? new AbortController().signal)
      })
      const spans: Tracer.Span[] = []
      const tracer = Tracer.make({
        span: (options) => {
          const span = new Tracer.NativeSpan(options)
          spans.push(span)
          return span
        }
      })
      const logged: string[] = []
      const logger = Logger.layer([
        Logger.make((options) => {
          logged.push(Logger.formatJson.log(options), inspect(options, { depth: 20 }))
        })
      ])
      const layer = PhotoSearch.layer.pipe(
        Layer.provide([
          noKeptPauses,
          memoryAnswers().layer,
          FetchHttpClient.layer.pipe(Layer.provide(fetch)),
          GuardedFetch.layer.pipe(
            Layer.provide([
              Layer.succeed(DnsResolver, { resolve: () => Effect.succeed([]) }),
              Layer.succeed(HttpsTransport, { send: () => Effect.never })
            ])
          ),
          Layer.succeed(PhotoSearchSettings, {
            userAgent: "test-agent",
            theMealDbKey: Option.none(),
            openverse: Option.none(),
            pixabayKey: Option.some(Redacted.make(key))
          })
        ])
      )
      return Effect.gen(function* () {
        const photos = yield* PhotoSearch
        const finding = yield* Effect.forkChild(photos.find(borscht, "picker").pipe(Effect.withSpan("test")))
        const resolving = yield* Effect.forkChild(Effect.flip(photos.resolve(ref(11))).pipe(Effect.withSpan("test")))
        yield* TestClock.adjust("1 minute")
        const found = yield* Fiber.join(finding)
        const error = yield* Fiber.join(resolving)
        assert.include(found.unavailable, "pixabay")
        assert.strictEqual(error._tag, "SourceUnavailable")
        // Both requests carried the key, and neither would follow a redirect.
        assert.deepStrictEqual(
          sent.map(([url, redirect]) => [url.includes(key), redirect]),
          [
            [true, "manual"],
            [true, "manual"]
          ]
        )
        assert.isAtLeast(spans.length, 2)
        const seen = inspect([spans, found, error, logged], { depth: 30, showHidden: true })
        assert.include(seen, "PhotoSearch.resolve")
        assert.notInclude(seen, key)
      }).pipe(Effect.provide(Layer.merge(layer, logger)), Effect.withTracer(tracer))
    })
  }
})

describe("PhotoSearch by plainer names", () => {
  const dish: Dish = {
    title: "Tikka turkey meatballs",
    en: "tikka turkey meatballs",
    plainer: ["turkey meatballs", "meatballs"]
  }
  /** What each source holds, by the words asked: Pixabay's headings. Nothing else has anything. */
  const holding = (headings: Readonly<Record<string, string>>, answers: Answers = {}): Answers => ({
    wikipedia: json({}),
    commonsSearch: json({}),
    openverse: json({ results: [] }),
    theMealDb: json({ meals: null }),
    pixabaySearch: (url) => {
      const words = url.searchParams.get("q") ?? ""
      const heading = headings[words]
      return heading === undefined ? pixabayFound() : pixabayFound(pixabayPhoto(words.length, heading))
    },
    ...answers
  })
  const withSources = (answers: Answers, store = memoryAnswers()) =>
    setup(
      answers,
      Option.some(Redacted.make("test-key")),
      {},
      Option.none(),
      Option.some(Redacted.make("invented-pixabay-key")),
      store
    )
  const lookUp = (given: Dish, use: PhotoUse = "suggestion") =>
    Effect.flatMap(Effect.service(PhotoSearch), (photos) => photos.find(given, use))
  /** What each source was asked, in order. */
  const askedBy = (requests: readonly { readonly url: URL }[]) => {
    const asked: Partial<Record<keyof Answers, string[]>> = {}
    for (const { url } of requests) {
      const { searchParams } = url
      const words = searchParams.get("q") ?? searchParams.get("gsrsearch") ?? searchParams.get("s") ?? ""
      ;(asked[sourceOf(url)] ??= []).push(words.replace("filetype:bitmap ", ""))
    }
    return asked
  }
  const names = ["tikka turkey meatballs", "turkey meatballs", "meatballs"]

  it.effect("stops at the exact name when it has a fitting photo", () => {
    const { layer, requests } = withSources(
      holding({ "tikka turkey meatballs": "Tikka turkey meatballs Photo", meatballs: "Meatballs Photo" })
    )
    return Effect.gen(function* () {
      const found = yield* lookUp(dish)
      assert.deepStrictEqual(titlesOf(found.fitting), ["Tikka turkey meatballs"])
      assert.deepStrictEqual(askedBy(requests).pixabaySearch, ["tikka turkey meatballs"])
      assert.deepStrictEqual(askedBy(requests).commonsSearch, ["tikka turkey meatballs"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("goes on to the first plainer name, and stops there", () => {
    const { layer, requests } = withSources(
      holding({ "turkey meatballs": "Turkey meatballs Photo", meatballs: "Meatballs Photo" })
    )
    return Effect.gen(function* () {
      const found = yield* lookUp(dish)
      assert.deepStrictEqual(titlesOf(found.fitting), ["Turkey meatballs"])
      assert.deepStrictEqual(askedBy(requests).pixabaySearch, names.slice(0, 2))
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks each source by three names at most, and Openverse by the exact one only", () => {
    const { layer, requests } = withSources(holding({ meatballs: "Meatballs in tomato sauce Photo" }))
    return Effect.gen(function* () {
      const found = yield* lookUp(dish)
      assert.deepStrictEqual(titlesOf(found.fitting), ["Meatballs in tomato sauce"])
      assert.deepStrictEqual(askedBy(requests), {
        wikipedia: names,
        commonsSearch: names,
        theMealDb: names,
        openverse: names.slice(0, 1),
        pixabaySearch: names
      })
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks Openverse by the plainer names too with a registered client", () => {
    const { layer, requests } = setup(
      holding({ meatballs: "Meatballs in tomato sauce Photo" }),
      Option.some(Redacted.make("test-key")),
      {},
      Option.some(client),
      Option.some(Redacted.make("invented-pixabay-key"))
    )
    return Effect.gen(function* () {
      yield* lookUp(dish)
      assert.deepStrictEqual(
        askedBy(requests.filter(({ url }) => url.pathname !== "/v1/auth_tokens/token/")).openverse,
        names
      )
    }).pipe(Effect.provide(layer))
  })

  it.effect("passes over raw food found by a plainer name", () => {
    const { layer } = withSources(
      holding({ "turkey meatballs": "Raw turkey meatballs Photo", meatballs: "Meatballs Photo" })
    )
    return Effect.gen(function* () {
      assert.deepStrictEqual(titlesOf((yield* lookUp(dish)).fitting), ["Meatballs"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("finds nothing after one search of each source for a dish with no plainer names", () => {
    const { layer, requests } = withSources(holding({ meatballs: "Meatballs Photo" }))
    return Effect.gen(function* () {
      const found = yield* lookUp({ title: "Tikka turkey meatballs" })
      assert.deepStrictEqual(found.fitting, [])
      assert.deepStrictEqual(askedBy(requests).pixabaySearch, ["tikka turkey meatballs"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("keeps a Member's picker to the exact name", () => {
    const { layer, requests } = withSources(holding({ meatballs: "Meatballs Photo" }))
    return Effect.gen(function* () {
      yield* lookUp(dish, "picker")
      assert.deepStrictEqual(askedBy(requests).pixabaySearch, ["tikka turkey meatballs"])
    }).pipe(Effect.provide(layer))
  })

  it.effect("asks Pixabay nothing on a later try, which reads the answers kept for each name", () => {
    const store = memoryAnswers()
    const answers = holding({ meatballs: "Meatballs Photo" })
    const first = withSources(answers, store)
    const later = withSources(answers, store)
    const never = withSources(answers)
    return Effect.gen(function* () {
      assert.deepStrictEqual((yield* lookUp(dish, "retry").pipe(Effect.provide(never.layer))).fitting, [])
      assert.isUndefined(askedBy(never.requests).pixabaySearch)
      yield* lookUp(dish).pipe(Effect.provide(first.layer))
      const again = yield* lookUp(dish, "retry").pipe(Effect.provide(later.layer))
      assert.deepStrictEqual(titlesOf(again.fitting), ["Meatballs"])
      assert.isUndefined(askedBy(later.requests).pixabaySearch)
    })
  })

  it.effect("does not wait again for a source that did not answer by an earlier name", () => {
    const { layer, requests } = withSources(holding({ meatballs: "Meatballs Photo" }, { commonsSearch: "hang" }))
    return Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(lookUp(dish))
      yield* TestClock.adjust(photoSourceTimeout)
      const found = yield* Fiber.join(fiber)
      assert.deepStrictEqual(titlesOf(found.fitting), ["Meatballs"])
      assert.deepStrictEqual(found.unavailable, ["wikimediaCommons"])
      assert.strictEqual(askedBy(requests).commonsSearch?.length, 1)
    }).pipe(Effect.provide(layer))
  })
})
