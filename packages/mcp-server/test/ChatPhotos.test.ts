import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, layer } from "@effect/vitest"
import { ChatPhotoRepository } from "@refood/db"
import { ChatPhotoFiles, HouseholdId, MemberId } from "@refood/domain"
import { Effect, FileSystem, Layer, Option, Path } from "effect"
import { SqlClient } from "effect/sql"
import { utimes } from "node:fs/promises"
import sharp from "sharp"
import { hasTestDatabase, TestDatabase } from "../../db/test/support/TestDatabase.ts"
import {
  ChatPhotoFilesLive,
  keepChatPhoto,
  maxUnsentPhotos,
  MediaSettings,
  MediaStore,
  sweepChatPhotos
} from "../src/index.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a01")
const olia = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a11"), householdId: home }
const taras = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d4a12"), householdId: home }

const image = Effect.promise(() =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer()
)

const Media = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped()
    const settings = Layer.succeed(MediaSettings, { root, maxImageBytes: 1_000_000 })
    return Layer.merge(settings, MediaStore.layer.pipe(Layer.provide([settings, Path.layer])))
  })
).pipe(Layer.provideMerge(NodeFileSystem.layer))

const Photos = ChatPhotoFilesLive.pipe(
  Layer.provideMerge(Layer.mergeAll(Media, ChatPhotoRepository.layer)),
  Layer.provideMerge(TestDatabase)
)

describe.skipIf(!hasTestDatabase)("chat photos nobody sent", () => {
  layer(Photos, { excludeTestServices: true })((it) => {
    it.effect("stay a day for their uploader, and then go with their files", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const store = yield* MediaStore
        const records = yield* ChatPhotoRepository
        const photos = yield* ChatPhotoFiles
        const { root } = yield* MediaSettings
        yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${olia.memberId}, ${home}, 'invented-one', 'Оля', 'uk'),
            (${taras.memberId}, ${home}, 'invented-two', 'Тарас', 'uk')
        `
        const stale = yield* keepChatPhoto({ store, records }, olia, yield* image)
        const fresh = yield* keepChatPhoto({ store, records }, olia, yield* image)
        assert.isTrue(Option.isSome(yield* photos.read(olia, fresh)))
        assert.isTrue(Option.isNone(yield* photos.read(taras, fresh)))

        // A file whose record is gone, as after a purge, is removed once it is old enough.
        const orphan = yield* keepChatPhoto({ store, records }, olia, yield* image)
        yield* sql`DELETE FROM chat_photos WHERE id = ${orphan}`
        assert.deepStrictEqual(yield* sweepChatPhotos({ store, records }), { chatPhotosSwept: 0 })
        const yesterday = new Date(Date.now() - 25 * 60 * 60 * 1000)
        for (const name of [`${orphan}.webp`, `${orphan}.thumb.webp`]) {
          yield* Effect.promise(() => utimes(`${root}/chats/${name}`, yesterday, yesterday))
        }
        yield* sql`UPDATE chat_photos SET created_at = now() - interval '25 hours' WHERE id = ${stale}`
        assert.deepStrictEqual(yield* sweepChatPhotos({ store, records }), { chatPhotosSwept: 2 })

        assert.deepStrictEqual([...(yield* records.all)], [fresh])
        assert.deepStrictEqual(
          (yield* store.chatPhotos).map((file) => file.id),
          [fresh]
        )
      })
    )

    it.effect("are limited for one Member, leaving no file for a refused upload", () =>
      Effect.gen(function* () {
        const store = yield* MediaStore
        const records = yield* ChatPhotoRepository
        const bytes = yield* image
        const keep = keepChatPhoto({ store, records }, taras, bytes)
        yield* Effect.replicateEffect(keep, maxUnsentPhotos)
        const before = (yield* store.chatPhotos).length
        assert.strictEqual((yield* Effect.flip(keep))._tag, "TooManyUnsentPhotos")
        assert.strictEqual((yield* store.chatPhotos).length, before)
      })
    )
  })
})
