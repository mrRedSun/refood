import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import type { MediaRepository } from "@refood/db"
import { HouseholdId, type MediaId, MemberId } from "@refood/domain"
import {
  DnsResolver,
  GuardedFetch,
  HttpsTransport,
  PhotoSearch,
  PhotoSearchSettings,
  type TransportResponse
} from "@refood/importer"
import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { randomBytes, randomUUID } from "node:crypto"
import sharp from "sharp"
import { sniffImage } from "../src/media/Images.ts"
import { MediaAccess } from "../src/media/MediaAccess.ts"
import { MediaStore } from "../src/media/MediaStore.ts"
import { ApiSettings } from "../src/Settings.ts"
import { hashToken } from "../src/Tokens.ts"
import { type FakeRecipeState, fakeRecipeAccess } from "./support/FakeRecipes.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { makeTestApp, testSettings, UnusedOidc } from "./support/TestApp.ts"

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
  "upload.wikimedia.org": { address: "93.184.215.14", type: "image/jpeg" }
}

const fakeFetch = (image: Uint8Array) =>
  GuardedFetch.layer.pipe(
    Layer.provide([
      Layer.succeed(DnsResolver, {
        resolve: (host) => Effect.succeed([{ address: hosts[host]?.address ?? "127.0.0.1", family: 4 as const }])
      }),
      Layer.succeed(HttpsTransport, {
        send: ({ host }) => {
          const answer = hosts[host]
          const headers: Record<string, string | undefined> = {
            "content-type": answer?.type,
            location: answer?.location
          }
          const body = answer?.size === undefined ? image : new Uint8Array(answer.size)
          return Effect.succeed<TransportResponse>({
            status: answer?.location === undefined ? 200 : 302,
            header: (name) => headers[name],
            readBody: () => Effect.succeed(body)
          })
        }
      })
    ])
  )

/** Wikimedia Commons knows one file; every other source has nothing. */
const fakeSources = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) => {
    const page = {
      title: "File:Borscht.jpg",
      imageinfo: [
        {
          url: "https://upload.wikimedia.org/wikipedia/commons/a/a7/Borscht.jpg",
          descriptionurl: "https://commons.wikimedia.org/wiki/File:Borscht.jpg",
          mime: "image/jpeg",
          extmetadata: { License: { value: "cc-by-sa-4.0" }, Artist: { value: "Invented Author" } }
        }
      ]
    }
    const body = url.hostname === "commons.wikimedia.org" ? { query: { pages: [page] } } : { results: [] }
    const status = url.hostname.endsWith("wikipedia.org") ? 404 : 200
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
  candidates: Schema.Array(Schema.Struct({ ref: Schema.Unknown })),
  unavailable: Schema.Array(Schema.String)
})
const Changes = Schema.Array(Schema.Struct({ _tag: Schema.String }))
const Tagged = Schema.Struct({ _tag: Schema.String, reason: Schema.optional(Schema.String) })

const body = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.promise((): Promise<unknown> => response.json()).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
    Effect.orDie
  )

const bytesOf = (response: Response) => Effect.promise(async () => new Uint8Array(await response.arrayBuffer()))

const member = (state: FakeState, name: string, household: HouseholdId) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, {
      subject: `subject-${name}`,
      displayName: name,
      locale: "uk",
      householdId: Option.some(household)
    })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return session
  })

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const root = yield* fs.makeTempDirectoryScoped()
  const image = yield* photo
  const state = emptyState()
  const recipes: FakeRecipeState = new Map()
  const records = new Map<MediaId, HouseholdId>()
  const settings = testSettings("https://auth.test")
  const config = Layer.succeed(ApiSettings, { ...settings, media: { ...settings.media, root } })
  const fetcher = fakeFetch(image)
  const media = Layer.mergeAll(
    fakeMediaAccess(records),
    MediaStore.layer.pipe(Layer.provide([NodeFileSystem.layer, Path.layer, config])),
    PhotoSearch.layer.pipe(
      Layer.provide([
        fakeSources,
        fetcher,
        Layer.succeed(PhotoSearchSettings, { userAgent: "refood-test", theMealDbKey: Option.none() })
      ])
    )
  )
  const app = yield* makeTestApp(state, UnusedOidc, "https://auth.test", {
    recipes: fakeRecipeAccess(recipes),
    media,
    fetcher
  })
  const home = HouseholdId.make(randomUUID())
  const olena = yield* member(state, "Olena", home)
  const stranger = yield* member(state, "Taras", HouseholdId.make(randomUUID()))
  const recipe = yield* body(View, yield* app.request("POST", "/api/recipes", { session: olena, json: borshch }))

  const upload = (bytes: Uint8Array, basedOn = recipe.revisionId, session = olena) =>
    app.request("PUT", `/api/recipes/${recipe.id}/photo/file?basedOn=${basedOn}`, { session, bytes })
  const choose = (chosen: unknown, basedOn = recipe.revisionId, session = olena) =>
    app.request("PUT", `/api/recipes/${recipe.id}/photo`, { session, json: { basedOn, photo: chosen } })
  /** Every file under the media root. */
  const files = fs
    .readDirectory(root, { recursive: true })
    .pipe(Effect.map((entries) => entries.filter((entry) => entry.includes(".")).toSorted()))

  return { app, olena, stranger, recipe, upload, choose, files, records, image }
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
        const { app, olena, recipe, upload, files, image } = yield* setup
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
        const { app, stranger, recipe, upload, choose, image } = yield* setup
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
        const { app, olena } = yield* setup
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
        const { upload, files, records, image } = yield* setup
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
        const { choose, files } = yield* setup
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
        const { app, olena, recipe, choose, files } = yield* setup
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
