import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import type { MediaRepository } from "@refood/db"
import {
  HouseholdId,
  type MediaId,
  MemberId,
  PhotoRef,
  PhotoSourceAnswers,
  PhotoSourcePauses,
  PixabayPhotoId
} from "@refood/domain"
import {
  BodyTooLarge,
  DnsResolver,
  GuardedFetch,
  HttpsTransport,
  PhotoSearch,
  PhotoSearchSettings,
  type TransportResponse
} from "@refood/importer"
import { Effect, FileSystem, Layer, Option, Path, Redacted, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { randomBytes, randomUUID } from "node:crypto"
import sharp from "sharp"
import { MediaSettings, MediaStore, sniffImage } from "@refood/mcp-server"
import { webAppContentSecurityPolicy } from "../src/http/WebApp.ts"
import { MediaAccess } from "../src/media/MediaAccess.ts"
import { hashToken } from "../src/Tokens.ts"
import { type FakeTranslator, fakeTranslations, fakeTranslator } from "./support/FakeTranslations.ts"
import { type FakeRecipeState, fakeRecipeAccess } from "./support/FakeRecipes.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { appOrigin, makeTestApp, testSettings, UnusedChatPhotos, UnusedOidc } from "./support/TestApp.ts"

/** A small JPEG, sideways by its EXIF orientation, with a camera description. */
const photo = Effect.promise(() =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "#b02030" } })
    .withExif({ IFD0: { Copyright: "Invented Owner", ImageDescription: "secret place" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()
)

/** Media records in memory, one set per Household, as the Postgres repository keeps them. */
const fakeMediaAccess = (records: Map<MediaId, HouseholdId>) =>
  Layer.succeed(MediaAccess, {
    forScope: ({ householdId }) =>
      Effect.succeed<MediaRepository["Service"]>({
        add: (id) => Effect.sync(() => void records.set(id, householdId)),
        has: (id) => Effect.sync(() => records.get(id) === householdId),
        remove: (id) =>
          Effect.sync(() => {
            if (records.get(id) === householdId) {
              records.delete(id)
            }
          })
      })
  })

/** An invented web, by host: what each answers, and which address each name resolves to. */
const hosts: Readonly<
  Record<
    string,
    { readonly address: string; readonly type?: string; readonly location?: string; readonly size?: number }
  >
> = {
  "photos.example": { address: "93.184.215.14", type: "image/jpeg" },
  "text.example": { address: "93.184.215.14", type: "text/html" },
  "liar.example": { address: "93.184.215.14", type: "image/jpeg", size: 100 },
  "huge.example": { address: "93.184.215.14", type: "image/jpeg", size: 1_000_000 },
  "inward.example": { address: "10.0.0.7", type: "image/jpeg" },
  "bounce.example": { address: "93.184.215.14", location: "https://inward.example/a.jpg" },
  "upload.wikimedia.org": { address: "93.184.215.14", type: "image/jpeg" },
  "pixabay.com": { address: "93.184.215.14", type: "image/jpeg" }
}

/** The files Commons knows, each with how its media host answers for it. */
const commonsFiles: Readonly<Record<string, (typeof hosts)[string]>> = {
  "Borscht.jpg": { address: "93.184.215.14", type: "image/jpeg" },
  "Bounced.jpg": { address: "93.184.215.14", location: "https://photos.example/a.jpg" },
  "Huge.jpg": { address: "93.184.215.14", type: "image/jpeg", size: 1_000_000 },
  "Page.jpg": { address: "93.184.215.14", type: "text/html" },
  "Liar.jpg": { address: "93.184.215.14", type: "image/jpeg", size: 100 }
}

const fakeFetch = (image: Uint8Array) =>
  GuardedFetch.layer.pipe(
    Layer.provide([
      Layer.succeed(DnsResolver, {
        resolve: (host) => Effect.succeed([{ address: hosts[host]?.address ?? "127.0.0.1", family: 4 as const }])
      }),
      Layer.succeed(HttpsTransport, {
        send: ({ host, url }) => {
          const file = url.pathname.split("/").at(-1) ?? ""
          const answer = (host === "upload.wikimedia.org" ? commonsFiles[file] : undefined) ?? hosts[host]
          const headers: Record<string, string | undefined> = {
            "content-type": answer?.type,
            location: answer?.location
          }
          const body = answer?.size === undefined ? image : new Uint8Array(answer.size)
          return Effect.succeed<TransportResponse>({
            status: answer?.location === undefined ? 200 : 302,
            header: (name) => headers[name],
            readBody: (maxBytes) => (body.length > maxBytes ? Effect.fail(new BodyTooLarge()) : Effect.succeed(body))
          })
        }
      })
    ])
  )

const pixabayPhoto = {
  id: 11,
  imageWidth: 4000,
  imageHeight: 3000,
  pageURL: "https://pixabay.com/photos/invented-11/",
  user: "Invented Photographer",
  heading: "Bowl of soup Photo",
  webformatURL: "https://pixabay.com/get/invented-web_640.jpg",
  largeImageURL: "https://pixabay.com/get/invented-large_1280.jpg"
}

const roomy = { member: { capacity: 100, refillPerHour: 100 }, client: { capacity: 100, refillPerHour: 100 } }

/** A search of Wikimedia Commons finds one file; every other source has nothing. */
const fakeSources = (asked: URL[]) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      asked.push(url)
      if (url.hostname === "pixabay.com") {
        const answer = { hits: [pixabayPhoto] }
        return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(JSON.stringify(answer))))
      }
      const named = url.searchParams.get("titles")?.slice("File:".length)
      const file = named ?? "Borscht.jpg"
      const page = {
        title: `File:${file}`,
        imageinfo: [
          {
            url: `https://upload.wikimedia.org/wikipedia/commons/a/a7/${file}`,
            descriptionurl: `https://commons.wikimedia.org/wiki/File:${file}`,
            mime: "image/jpeg",
            extmetadata: { License: { value: "cc-by-sa-4.0" }, Artist: { value: "Invented Author" } }
          }
        ]
      }
      const commons = Object.hasOwn(commonsFiles, file) ? { query: { pages: [page] } } : {}
      const body = url.hostname === "commons.wikimedia.org" ? commons : { results: [] }
      const openversePhoto = url.hostname === "api.openverse.org" && url.pathname !== "/v1/images/"
      const status = openversePhoto ? 404 : 200
      return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(JSON.stringify(body), { status })))
    })
  )

const borshch = {
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
}

const Image = Schema.Struct({
  mediaId: Schema.String,
  source: Schema.String,
  license: Schema.String,
  author: Schema.NullOr(Schema.String),
  sourceUrl: Schema.NullOr(Schema.String)
})
const View = Schema.Struct({
  id: Schema.String,
  revisionId: Schema.String,
  revisionNumber: Schema.Number,
  image: Schema.NullOr(Image)
})
const Found = Schema.Struct({
  candidates: Schema.Array(Schema.Struct({ ref: PhotoRef, thumbnailUrl: Schema.String })),
  unavailable: Schema.Array(Schema.String),
  englishOnly: Schema.Array(Schema.String)
})
const Changes = Schema.Array(Schema.Struct({ _tag: Schema.String }))
const Tagged = Schema.Struct({ _tag: Schema.String, reason: Schema.optional(Schema.String) })

const body = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.promise((): Promise<unknown> => response.json()).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
    Effect.orDie
  )

const bytesOf = (response: Response) => Effect.promise(async () => new Uint8Array(await response.arrayBuffer()))

const member = (state: FakeState, name: string, household: Option.Option<HouseholdId>) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, {
      subject: `subject-${name}`,
      displayName: name,
      locale: "uk",
      householdId: household
    })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return session
  })

const setup = (
  served?: Uint8Array,
  pixabayKey: Option.Option<Redacted.Redacted> = Option.none(),
  translator = fakeTranslator(),
  written: object = borshch
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped()
    const image = served ?? (yield* photo)
    const state = emptyState()
    const recipes: FakeRecipeState = new Map()
    const records = new Map<MediaId, HouseholdId>()
    const settings = testSettings("https://auth.test")
    const fetcher = fakeFetch(image)
    const asked: URL[] = []
    const kept = new Map<string, string>()
    const media = Layer.mergeAll(
      fakeMediaAccess(records),
      UnusedChatPhotos,
      MediaStore.layer.pipe(
        Layer.provide([
          NodeFileSystem.layer,
          Path.layer,
          Layer.succeed(MediaSettings, { root, maxImageBytes: settings.media.maxImageBytes })
        ])
      ),
      PhotoSearch.layer.pipe(
        Layer.provide([
          fakeSources(asked),
          fetcher,
          Layer.succeed(PhotoSourcePauses, {
            read: Effect.sync(() => new Map<string, number>()),
            keep: () => Effect.void
          }),
          Layer.succeed(PhotoSourceAnswers, {
            read: (request) => Effect.sync(() => Option.fromUndefinedOr(kept.get(request))),
            keep: (request, answer) => Effect.sync(() => void kept.set(request, answer))
          }),
          Layer.succeed(PhotoSearchSettings, {
            userAgent: "refood-test",
            theMealDbKey: Option.none(),
            openverse: Option.none(),
            pixabayKey
          })
        ])
      )
    )
    const app = yield* makeTestApp(state, UnusedOidc, "https://auth.test", {
      recipes: fakeRecipeAccess(recipes),
      media,
      fetcher,
      translations: fakeTranslations(recipes, translator, roomy)
    })
    const home = HouseholdId.make(randomUUID())
    const olena = yield* member(state, "Olena", Option.some(home))
    const stranger = yield* member(state, "Taras", Option.some(HouseholdId.make(randomUUID())))
    const recipe = yield* body(View, yield* app.request("POST", "/api/recipes", { session: olena, json: written }))

    const upload = (bytes: Uint8Array, basedOn = recipe.revisionId, session = olena) =>
      app.request("PUT", `/api/recipes/${recipe.id}/photo/file?basedOn=${basedOn}`, { session, bytes })
    const choose = (chosen: unknown, basedOn = recipe.revisionId, session = olena) =>
      app.request("PUT", `/api/recipes/${recipe.id}/photo`, { session, json: { basedOn, photo: chosen } })
    /** Every file under the media root. */
    const files = fs
      .readDirectory(root, { recursive: true })
      .pipe(Effect.map((entries) => entries.filter((entry) => entry.includes(".")).toSorted()))

    const search = (query = "") => app.request("GET", `/api/recipes/${recipe.id}/photos${query}`, { session: olena })

    return { app, state, olena, stranger, recipe, upload, choose, search, asked, files, records, image }
  })

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provide(NodeFileSystem.layer))

describe("sniffImage", () => {
  it("knows JPEG, PNG and WebP by their bytes and nothing else", () => {
    const of = (text: string) => sniffImage(new TextEncoder().encode(text))
    assert.strictEqual(sniffImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "jpeg")
    assert.strictEqual(of("RIFF0000WEBPVP8 "), "webp")
    assert.isUndefined(of('<svg xmlns="http://www.w3.org/2000/svg"/>'))
    assert.isUndefined(of("GIF89a"))
    assert.isUndefined(of("RIFF0000WAVE"))
    assert.isUndefined(of(""))
  })
})

describe("Recipe photos", () => {
  it.live("an upload becomes a revision with an upright WebP and thumbnail without metadata", () =>
    run(
      Effect.gen(function* () {
        const { app, olena, recipe, upload, files, image } = yield* setup()
        const response = yield* upload(image)
        assert.strictEqual(response.status, 200)
        const pictured = yield* body(View, response)
        assert.strictEqual(pictured.revisionNumber, 2)
        assert.strictEqual(pictured.image?.license, "uploaded")
        assert.isNotNull(pictured.image)
        const id = pictured.image.mediaId
        assert.strictEqual((yield* files).length, 2)

        for (const path of [`/media/${id}`, `/media/${id}/thumbnail`]) {
          const served = yield* app.request("GET", path, { session: olena })
          assert.strictEqual(served.status, 200)
          assert.strictEqual(served.headers.get("content-type"), "image/webp")
          assert.strictEqual(served.headers.get("cache-control"), "private, no-cache")
          const bytes = yield* bytesOf(served)
          const metadata = yield* Effect.promise(() => sharp(bytes).metadata())
          assert.strictEqual(metadata.format, "webp")
          assert.deepStrictEqual([metadata.width, metadata.height], [20, 40])
          for (const stripped of [metadata.exif, metadata.icc, metadata.xmp, metadata.orientation]) {
            assert.isUndefined(stripped)
          }
          const etag = served.headers.get("etag") ?? ""
          const again = yield* app.request("GET", path, { session: olena, headers: { "if-none-match": etag } })
          assert.strictEqual(again.status, 304)
        }

        const diff = yield* app.request(
          "GET",
          `/api/recipes/${recipe.id}/diff?from=${recipe.revisionId}&to=${pictured.revisionId}`,
          { session: olena }
        )
        assert.deepStrictEqual(
          (yield* body(Changes, diff)).map((change) => change._tag),
          ["ImageChanged"]
        )

        const restored = yield* app.request("POST", `/api/recipes/${recipe.id}/restore`, {
          session: olena,
          json: { revisionId: recipe.revisionId, basedOn: pictured.revisionId }
        })
        assert.isNull((yield* body(View, restored)).image)
      })
    )
  )

  it.live("another Household cannot read, change or learn of an image", () =>
    run(
      Effect.gen(function* () {
        const { app, stranger, recipe, upload, choose, image } = yield* setup()
        const pictured = yield* body(View, yield* upload(image))
        const id = pictured.image?.mediaId ?? ""
        const etag = `"${id}-full"`
        for (const response of [
          yield* app.request("GET", `/media/${id}`, { session: stranger }),
          yield* app.request("GET", `/media/${id}/thumbnail`, { session: stranger }),
          yield* app.request("GET", `/media/${id}`, { session: stranger, headers: { "if-none-match": etag } }),
          yield* app.request("GET", `/media/${randomUUID()}`, { session: stranger }),
          yield* app.request("GET", `/api/recipes/${recipe.id}/photos`, { session: stranger }),
          yield* upload(image, pictured.revisionId, stranger),
          yield* choose({ _tag: "Link", url: "https://photos.example/a.jpg" }, pictured.revisionId, stranger)
        ]) {
          assert.strictEqual(response.status, 404)
        }
        assert.strictEqual((yield* app.request("GET", `/media/${id}`)).status, 401)
      })
    )
  )

  it.live("an id that is not a UUID never reaches the file system", () =>
    run(
      Effect.gen(function* () {
        const { app, olena } = yield* setup()
        for (const id of ["..%2F..%2Fetc%2Fpasswd", "%2Fetc%2Fpasswd", "x.webp"]) {
          const response = yield* app.request("GET", `/media/${id}`, { session: olena })
          assert.include([400, 404], response.status, id)
        }
      })
    )
  )

  it.live("refuses what is not an image, is too large or is based on a stale revision, keeping no file", () =>
    run(
      Effect.gen(function* () {
        const { upload, files, records, image } = yield* setup()
        const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')
        assert.strictEqual((yield* upload(svg)).status, 415)
        const truncated = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x01])
        assert.strictEqual((yield* upload(truncated)).status, 415)
        assert.strictEqual((yield* upload(new Uint8Array(64 * 1024 + 1))).status, 413)
        const stale = yield* upload(image, randomUUID())
        assert.strictEqual(stale.status, 409)
        assert.deepStrictEqual(yield* files, [])
        assert.strictEqual(records.size, 0)
      })
    )
  )

  it.live("fetches a pasted link only from public addresses, within type and size limits", () =>
    run(
      Effect.gen(function* () {
        const { choose, files } = yield* setup()
        const refusals = [
          ["http://photos.example/a.jpg", 422, "refused"],
          ["https://127.0.0.1/a.jpg", 422, "refused"],
          ["https://[::ffff:10.0.0.1]/a.jpg", 422, "refused"],
          ["https://inward.example/a.jpg", 422, "refused"],
          ["https://bounce.example/a.jpg", 422, "refused"],
          ["https://text.example/page", 415, undefined],
          ["https://liar.example/a.jpg", 415, undefined],
          ["https://huge.example/a.jpg", 413, undefined]
        ] as const
        for (const [url, status, reason] of refusals) {
          const response = yield* choose({ _tag: "Link", url })
          assert.strictEqual(response.status, status, url)
          assert.strictEqual((yield* body(Tagged, response)).reason, reason, url)
        }
        assert.deepStrictEqual(yield* files, [])

        const response = yield* choose({ _tag: "Link", url: "https://photos.example/a.jpg" })
        assert.strictEqual(response.status, 200)
        const image = (yield* body(View, response)).image
        assert.isNotNull(image)
        assert.strictEqual(image.source, "link")
        assert.strictEqual(image.sourceUrl, "https://photos.example/a.jpg")
      })
    )
  )

  it.live("finds photos, and picking one stores it locally with its credit", () =>
    run(
      Effect.gen(function* () {
        const { app, olena, recipe, choose, files } = yield* setup()
        const found = yield* body(
          Found,
          yield* app.request("GET", `/api/recipes/${recipe.id}/photos`, { session: olena })
        )
        assert.deepStrictEqual(found.unavailable, [])
        const [candidate] = found.candidates
        assert.isDefined(candidate)
        const pictured = yield* body(View, yield* choose({ _tag: "Found", ref: candidate.ref }))
        assert.strictEqual(pictured.revisionNumber, 2)
        assert.deepStrictEqual(
          { ...pictured.image, mediaId: undefined },
          {
            mediaId: undefined,
            source: "wikimediaCommons",
            license: "CC-BY-SA",
            author: "Invented Author",
            sourceUrl: "https://commons.wikimedia.org/wiki/File:Borscht.jpg"
          }
        )
        assert.strictEqual((yield* files).length, 2)
      })
    )
  )
})

describe("Pixabay photos", () => {
  it.live("are previewed, picked and shown with their credit, and no answer holds the key or an image address", () =>
    run(
      Effect.gen(function* () {
        const key = "invented-pixabay-key"
        const { app, olena, recipe, choose, search } = yield* setup(undefined, Option.some(Redacted.make(key)))
        const answers: string[] = []
        const text = (response: Response) =>
          Effect.promise(() => response.clone().text()).pipe(
            Effect.tap((answer) => Effect.sync(() => answers.push(answer, JSON.stringify([...response.headers])))),
            Effect.as(response)
          )

        const found = yield* body(Found, yield* Effect.flatMap(search("?q=soup"), text))
        const offer = found.candidates.find((candidate) => candidate.ref._tag === "Pixabay")
        assert.isDefined(offer)
        assert.deepStrictEqual(offer.ref, PhotoRef.cases.Pixabay.make({ photoId: PixabayPhotoId.make(11) }))
        const preview = yield* app.request("GET", offer.thumbnailUrl, { session: olena })
        assert.strictEqual(preview.status, 200)

        const pictured = yield* body(View, yield* Effect.flatMap(choose({ _tag: "Found", ref: offer.ref }), text))
        const credit = {
          source: "pixabay",
          license: "Pixabay",
          author: "Invented Photographer",
          sourceUrl: "https://pixabay.com/photos/invented-11/"
        }
        assert.deepStrictEqual({ ...pictured.image, mediaId: undefined }, { mediaId: undefined, ...credit })
        const shown = yield* body(
          View,
          yield* Effect.flatMap(app.request("GET", `/api/recipes/${recipe.id}`, { session: olena }), text)
        )
        assert.deepStrictEqual(shown.image, pictured.image)
        assert.notInclude(answers.join(), key)
        assert.notInclude(answers.join(), "pixabay.com/get")
      })
    )
  )
})

/** The picker of a Recipe, as one Member opens it. Pixabay is set up. */
describe("the photo picker's search", () => {
  const key = Option.some(Redacted.make("invented-pixabay-key"))
  const pixabay = (asked: readonly URL[]) => asked.filter((url) => url.hostname === "pixabay.com")
  const open = (translator: FakeTranslator, written?: object) =>
    Effect.gen(function* () {
      const { asked, search } = yield* setup(undefined, key, translator, written)
      const look = (query?: string) => Effect.flatMap(search(query), (response) => body(Found, response))
      return { asked, look }
    })

  it.live("searches a Ukrainian Recipe by its English name too, translated once and asked once", () =>
    run(
      Effect.gen(function* () {
        const translator = { ...fakeTranslator(), english: "borscht" }
        const { asked, look } = yield* open(translator)
        const first = yield* look()
        const second = yield* look()
        for (const found of [first, second]) {
          assert.include(
            found.candidates.map(({ ref }) => ref._tag),
            "Pixabay"
          )
          assert.deepStrictEqual(found.englishOnly, [])
        }
        assert.deepStrictEqual(
          pixabay(asked).map((url) => url.searchParams.get("q")),
          ["borscht"]
        )
        assert.deepStrictEqual(
          translator.calls.map(({ to, text }) => [to, text]),
          [["en", { title: "Борщ" }]]
        )
      })
    )
  )

  it.live("searches an English Recipe and a Member's own words as they are, translating nothing", () =>
    run(
      Effect.gen(function* () {
        const translator = fakeTranslator()
        const { asked, look } = yield* open(translator, { ...borshch, title: "Borscht", locale: "en" })
        yield* look()
        assert.deepStrictEqual((yield* look("?q=%D1%81%D1%83%D0%BF")).englishOnly, ["pixabay"])
        assert.deepStrictEqual(translator.calls, [])
        assert.deepStrictEqual(
          pixabay(asked).map((url) => url.searchParams.get("q")),
          ["borscht"]
        )
      })
    )
  )

  for (const [name, broken] of [
    ["fails", { failing: true }],
    ["does not answer in time", { hanging: true }]
  ] as const) {
    it.live(
      `searches by the title alone when the translator ${name}`,
      () =>
        run(
          Effect.gen(function* () {
            const { asked, look } = yield* open({ ...fakeTranslator(), ...broken })
            const found = yield* look()
            assert.isNotEmpty(found.candidates)
            assert.deepStrictEqual(found.englishOnly, ["pixabay"])
            assert.deepStrictEqual(pixabay(asked), [])
          })
        ),
      15_000
    )
  }

  it.live("says nothing of English where Pixabay is not set up", () =>
    run(
      Effect.gen(function* () {
        const { search } = yield* setup(undefined, Option.none(), { ...fakeTranslator(), failing: true })
        assert.deepStrictEqual((yield* body(Found, yield* search())).englishOnly, [])
      })
    )
  )
})

/** The preview path the api would name for a Commons file. */
const previewOf = (file: string) =>
  `/api/recipes/photos/preview?${new URLSearchParams({ ref: JSON.stringify({ _tag: "Commons", file }) }).toString()}`

describe("Found photo previews", () => {
  it.live("every preview is on the app's own origin, which its CSP allows, as a small private WebP", () =>
    run(
      Effect.gen(function* () {
        const large = yield* Effect.promise(() =>
          sharp({ create: { width: 1200, height: 900, channels: 3, background: "#b02030" } })
            .withExif({ IFD0: { Copyright: "Invented Owner" } })
            .jpeg()
            .toBuffer()
        )
        const { app, olena, search, asked } = yield* setup(large)
        const found = yield* body(Found, yield* search())
        assert.isNotEmpty(found.candidates)
        const looked = asked.length

        assert.include(
          webAppContentSecurityPolicy.split("; ").find((directive) => directive.startsWith("img-src ")),
          "'self'"
        )
        for (const { thumbnailUrl } of found.candidates) {
          assert.isTrue(thumbnailUrl.startsWith("/") && !thumbnailUrl.startsWith("//"), thumbnailUrl)
          assert.strictEqual(new URL(thumbnailUrl, appOrigin).origin, appOrigin)

          const served = yield* app.request("GET", thumbnailUrl, { session: olena })
          assert.strictEqual(served.status, 200)
          assert.strictEqual(served.headers.get("content-type"), "image/webp")
          assert.strictEqual(served.headers.get("cache-control"), "private, max-age=86400")
          assert.strictEqual(served.headers.get("cross-origin-resource-policy"), "same-origin")
          const bytes = yield* bytesOf(served)
          const metadata = yield* Effect.promise(() => sharp(bytes).metadata())
          assert.deepStrictEqual([metadata.format, metadata.width, metadata.height], ["webp", 480, 360])
          assert.isUndefined(metadata.exif)
        }
        // The photos just found are remembered, so showing them asks no source again.
        assert.strictEqual(asked.length, looked)
      })
    )
  )

  it.live("refuses a caller without a session or a Household", () =>
    run(
      Effect.gen(function* () {
        const { app, state, asked } = yield* setup()
        assert.strictEqual((yield* app.request("GET", previewOf("Borscht.jpg"))).status, 401)
        const outside = yield* member(state, "Ivan", Option.none())
        const response = yield* app.request("GET", previewOf("Borscht.jpg"), { session: outside })
        assert.strictEqual(response.status, 409)
        assert.deepStrictEqual(asked, [])
      })
    )
  )

  it.live("refuses an unknown reference, a redirect elsewhere and anything but an image within the size", () =>
    run(
      Effect.gen(function* () {
        const { app, olena } = yield* setup()
        const openverse = new URLSearchParams({
          ref: JSON.stringify({ _tag: "Openverse", imageId: "3b33735e-176b-47e9-9214-fcc8096fac53" })
        })
        const refusals = [
          [previewOf("Unknown.jpg"), 404, "PhotoNotFound"],
          [`/api/recipes/photos/preview?${openverse.toString()}`, 404, "PhotoNotFound"],
          [previewOf("Bounced.jpg"), 422, "ImageUnavailable"],
          [previewOf("Huge.jpg"), 413, "ImageTooLarge"],
          [previewOf("Page.jpg"), 415, "ImageUnsupported"],
          [previewOf("Liar.jpg"), 415, "ImageUnsupported"]
        ] as const
        for (const [path, status, tag] of refusals) {
          const response = yield* app.request("GET", path, { session: olena })
          assert.strictEqual(response.status, status, path)
          assert.strictEqual((yield* body(Tagged, response))._tag, tag, path)
        }
      })
    )
  )

  it.live("takes a reference only, never a URL", () =>
    run(
      Effect.gen(function* () {
        const { app, olena, asked } = yield* setup()
        for (const ref of ["https://photos.example/a.jpg", '{"url":"https://photos.example/a.jpg"}', ""]) {
          const path = `/api/recipes/photos/preview?${new URLSearchParams({ ref }).toString()}`
          assert.strictEqual((yield* app.request("GET", path, { session: olena })).status, 400, ref)
        }
        assert.deepStrictEqual(asked, [])
      })
    )
  )

  it.live("searches for the Recipe's title, or for the text the Member typed instead", () =>
    run(
      Effect.gen(function* () {
        const { search, asked } = yield* setup()
        const searched = () =>
          asked.flatMap((url) =>
            url.hostname === "commons.wikimedia.org" ? (url.searchParams.get("gsrsearch") ?? []) : []
          )
        yield* search()
        yield* search(`?${new URLSearchParams({ q: "вареники" }).toString()}`)
        assert.deepStrictEqual(searched(), ["filetype:bitmap Борщ", "filetype:bitmap вареники"])
        assert.strictEqual((yield* search("?q=%20%20")).status, 400)
        assert.strictEqual((yield* search(`?q=${"a".repeat(201)}`)).status, 400)
      })
    )
  )
})
