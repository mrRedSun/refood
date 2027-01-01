import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, it } from "@effect/vitest"
import { AvatarRepository } from "@refood/db"
import { HouseholdId, MemberId } from "@refood/domain"
import { PhotoSearch } from "@refood/importer"
import { MediaSettings, MediaStore, sweepAvatars } from "@refood/mcp-server"
import { Effect, FileSystem, Layer, Option, Path, Schema } from "effect"
import { randomBytes, randomUUID } from "node:crypto"
import sharp from "sharp"
import { MediaAccess } from "../src/media/MediaAccess.ts"
import { hashToken } from "../src/Tokens.ts"
import { addSession, emptyState, type FakeState } from "./support/Fakes.ts"
import { makeTestApp, testSettings, UnusedOidc, UnusedChatPhotos } from "./support/TestApp.ts"

const maxImageBytes = 64 * 1024

/** A wide JPEG lying on its side by its EXIF orientation, with a place and an owner in it. */
const sideways = Effect.promise(() =>
  sharp({ create: { width: 900, height: 600, channels: 3, background: "#2a7f62" } })
    .withExif({ IFD0: { Copyright: "Invented Owner", ImageDescription: "secret place" } })
    .withMetadata({ orientation: 6 })
    .jpeg()
    .toBuffer()
)

const small = Effect.promise(() =>
  sharp({ create: { width: 90, height: 40, channels: 3, background: "#b02030" } })
    .png()
    .toBuffer()
)

const Picture = Schema.Struct({ memberId: Schema.String, avatarId: Schema.String })
const Listed = Schema.Array(Picture)
const Tagged = Schema.Struct({ _tag: Schema.String })

const read = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, response: Response) =>
  Effect.promise((): Promise<unknown> => response.json()).pipe(
    Effect.flatMap((value) => Schema.decodeUnknownEffect(schema)(value)),
    Effect.orDie
  )

const bytesOf = (response: Response) => Effect.promise(async () => new Uint8Array(await response.arrayBuffer()))

const member = (state: FakeState, name: string, household: Option.Option<HouseholdId>) =>
  Effect.gen(function* () {
    const id = MemberId.make(randomUUID())
    state.members.set(id, { subject: `subject-${name}`, displayName: name, locale: "uk", householdId: household })
    const session = randomBytes(32).toString("base64url")
    yield* addSession(state, id, hashToken(session))
    return { id, session }
  })

const unused = () => Effect.die(new Error("Recipe photos are not part of this test"))

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem
  const root = yield* fs.makeTempDirectoryScoped()
  const state = emptyState()
  const store = MediaStore.layer.pipe(
    Layer.provide([NodeFileSystem.layer, Path.layer, Layer.succeed(MediaSettings, { root, maxImageBytes })])
  )
  const media = Layer.mergeAll(
    store,
    UnusedChatPhotos,
    Layer.succeed(MediaAccess, { forScope: unused }),
    Layer.succeed(PhotoSearch, { find: unused, resolve: unused, preview: unused, download: unused })
  )
  const settings = testSettings("https://auth.test")
  assert.strictEqual(settings.media.maxImageBytes, maxImageBytes)
  const app = yield* makeTestApp(state, UnusedOidc, "https://auth.test", { media })

  const home = Option.some(HouseholdId.make(randomUUID()))
  const olena = yield* member(state, "Olena", home)
  const taras = yield* member(state, "Taras", home)
  const stranger = yield* member(state, "Sam", Option.some(HouseholdId.make(randomUUID())))
  const loner = yield* member(state, "Ira", Option.none())

  const upload = (bytes: Uint8Array, session: string) => app.request("PUT", "/api/avatar", { session, bytes })
  const uploaded = (bytes: Uint8Array, session: string) =>
    Effect.gen(function* () {
      const response = yield* upload(bytes, session)
      assert.strictEqual(response.status, 200)
      return yield* read(Picture, response)
    })
  const picture = (avatarId: string, session?: string) =>
    app.request("GET", `/media/avatars/${avatarId}`, session === undefined ? {} : { session })
  const listed = (session: string) =>
    Effect.flatMap(app.request("GET", "/api/avatars", { session }), (response) => read(Listed, response))
  const files = Effect.map(fs.readDirectory(root, { recursive: true }), (names) =>
    names.filter((name) => name.includes("."))
  )

  return { app, state, root, store, olena, taras, stranger, loner, upload, uploaded, picture, listed, files }
})

const run = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.provide(NodeFileSystem.layer))

describe("profile pictures", () => {
  it.live("stores an upload upright, square and small, with nothing of the original but its pixels", () =>
    run(
      Effect.gen(function* () {
        const { files, olena, picture, uploaded } = yield* setup
        const original = yield* sideways
        const saved = yield* uploaded(original, olena.session)
        assert.strictEqual(saved.memberId, olena.id)

        const response = yield* picture(saved.avatarId, olena.session)
        assert.strictEqual(response.status, 200)
        assert.strictEqual(response.headers.get("content-type"), "image/webp")
        assert.strictEqual(response.headers.get("cache-control"), "private, max-age=31536000, immutable")
        assert.strictEqual(response.headers.get("vary"), "cookie")
        const stored = yield* bytesOf(response)
        const metadata = yield* Effect.promise(() => sharp(stored).metadata())
        assert.deepStrictEqual([metadata.format, metadata.width, metadata.height], ["webp", 512, 512])
        assert.isUndefined(metadata.exif)
        assert.isUndefined(metadata.orientation)
        assert.isUndefined(metadata.icc)
        assert.notInclude(Buffer.from(stored).toString("latin1"), "secret place")
        assert.deepStrictEqual(yield* files, [`members/${olena.id}/${saved.avatarId}.webp`])
      })
    )
  )

  it.live("does not enlarge a small picture, and cuts it square", () =>
    run(
      Effect.gen(function* () {
        const { loner, picture, uploaded } = yield* setup
        const saved = yield* uploaded(yield* small, loner.session)
        const stored = yield* bytesOf(yield* picture(saved.avatarId, loner.session))
        const metadata = yield* Effect.promise(() => sharp(stored).metadata())
        assert.deepStrictEqual([metadata.width, metadata.height], [40, 40])
      })
    )
  )

  it.live("shows it to the Household, and to nobody else as anything but a missing picture", () =>
    run(
      Effect.gen(function* () {
        const { app, listed, loner, olena, picture, state, stranger, taras, uploaded } = yield* setup
        const saved = yield* uploaded(yield* small, olena.session)

        assert.strictEqual((yield* picture(saved.avatarId, taras.session)).status, 200)
        assert.deepStrictEqual(yield* listed(taras.session), [saved])

        const unknown = yield* picture(randomUUID(), taras.session)
        const missing = yield* read(Tagged, unknown)
        for (const other of [stranger, loner]) {
          const refused = yield* picture(saved.avatarId, other.session)
          assert.strictEqual(refused.status, unknown.status)
          assert.deepStrictEqual(yield* read(Tagged, refused), missing)
          assert.deepStrictEqual(yield* listed(other.session), [])
        }
        assert.strictEqual((yield* picture(saved.avatarId)).status, 401)
        assert.strictEqual((yield* app.request("GET", "/api/avatars")).status, 401)

        // Leaving the Household hides it from there.
        const stored = state.members.get(olena.id)
        assert.isDefined(stored)
        stored.householdId = Option.none()
        assert.strictEqual((yield* picture(saved.avatarId, taras.session)).status, 404)
        assert.deepStrictEqual(yield* listed(taras.session), [])
        assert.strictEqual((yield* picture(saved.avatarId, olena.session)).status, 200)
      })
    )
  )

  it.live("replaces and removes the caller's own picture only, deleting the old file", () =>
    run(
      Effect.gen(function* () {
        const { app, files, listed, olena, picture, taras, uploaded } = yield* setup
        const first = yield* uploaded(yield* small, olena.session)
        const theirs = yield* uploaded(yield* small, taras.session)
        const second = yield* uploaded(yield* sideways, olena.session)
        assert.notStrictEqual(second.avatarId, first.avatarId)
        assert.strictEqual((yield* picture(first.avatarId, olena.session)).status, 404)
        assert.sameMembers(yield* files, [
          `members/${olena.id}/${second.avatarId}.webp`,
          `members/${taras.id}/${theirs.avatarId}.webp`
        ])

        const removed = yield* app.request("DELETE", "/api/avatar", { session: olena.session })
        assert.strictEqual(removed.status, 204)
        assert.deepStrictEqual(yield* listed(olena.session), [theirs])
        assert.deepStrictEqual(yield* files, [`members/${taras.id}/${theirs.avatarId}.webp`])
        // Removing nothing is not an error.
        assert.strictEqual((yield* app.request("DELETE", "/api/avatar", { session: olena.session })).status, 204)
      })
    )
  )

  it.live("refuses what is too large, broken or not an image, and changes nothing", () =>
    run(
      Effect.gen(function* () {
        const { files, listed, olena, upload, uploaded } = yield* setup
        const saved = yield* uploaded(yield* small, olena.session)
        const tooManyPixels = yield* Effect.promise(() =>
          sharp({ create: { width: 7000, height: 7000, channels: 3, background: "#000000" } })
            .png({ compressionLevel: 9 })
            .toBuffer()
        )
        const jpeg = yield* sideways
        const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypheic"), randomBytes(64)])
        const cases = [
          ["more bytes than the limit", new Uint8Array(maxImageBytes + 1), 413, "ImageTooLarge"],
          ["more pixels than the limit", tooManyPixels, 413, "ImageTooLarge"],
          ["a broken JPEG", jpeg.subarray(0, 300), 415, "ImageUnsupported"],
          ["text", Buffer.from("not a picture"), 415, "ImageUnsupported"],
          ["SVG", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 415, "ImageUnsupported"],
          ["HEIC, which the server cannot decode", heic, 415, "ImageUnsupported"]
        ] as const
        for (const [name, bytes, status, tag] of cases) {
          const response = yield* upload(bytes, olena.session)
          assert.strictEqual(response.status, status, name)
          assert.strictEqual((yield* read(Tagged, response))._tag, tag, name)
        }
        assert.deepStrictEqual(yield* listed(olena.session), [saved])
        assert.deepStrictEqual(yield* files, [`members/${olena.id}/${saved.avatarId}.webp`])
      })
    )
  )

  it.live("passes over a picture that is gone by the time it is looked at", () =>
    run(
      Effect.gen(function* () {
        const { olena, root, store, uploaded } = yield* setup
        const fs = yield* FileSystem.FileSystem
        const kept = yield* uploaded(yield* small, olena.session)
        // A name the listing holds and `stat` no longer finds.
        yield* fs.symlink(`${root}/nothing`, `${root}/members/${olena.id}/${randomUUID()}.webp`)
        const found = yield* Effect.flatMap(MediaStore, (media) => media.avatars).pipe(Effect.provide(store))
        assert.deepStrictEqual(
          found.map((file) => String(file.avatarId)),
          [kept.avatarId]
        )
      })
    )
  )

  it.live("sweeps away the picture of a deleted account, once it is old enough to be nobody's upload", () =>
    run(
      Effect.gen(function* () {
        const { files, olena, root, state, store, taras, uploaded } = yield* setup
        const fs = yield* FileSystem.FileSystem
        const orphan = yield* uploaded(yield* small, olena.session)
        const kept = yield* uploaded(yield* small, taras.session)
        // What the database's cascade does when a Member is deleted.
        state.avatars.delete(olena.id)

        const sweep = Effect.gen(function* () {
          const media = yield* MediaStore
          return yield* sweepAvatars({
            store: media,
            records: AvatarRepository.of({
              all: Effect.sync(() => new Set(state.avatars.values())),
              visibleTo: unused,
              ownerFor: unused,
              replace: unused,
              remove: unused
            })
          })
        }).pipe(Effect.provide(store))

        assert.deepStrictEqual(yield* sweep, { avatarsSwept: 0 })
        const earlier = new Date(Date.now() - 2 * 60 * 60 * 1000)
        yield* fs.utimes(`${root}/members/${olena.id}/${orphan.avatarId}.webp`, earlier, earlier)
        assert.deepStrictEqual(yield* sweep, { avatarsSwept: 1 })
        assert.deepStrictEqual(yield* files, [`members/${taras.id}/${kept.avatarId}.webp`])
      })
    )
  )
})
