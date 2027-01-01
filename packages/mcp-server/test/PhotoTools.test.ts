import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, layer } from "@effect/vitest"
import {
  ChangeContext,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  RecipeRepository,
  RecipeRepositoryLive
} from "@refood/db"
import {
  CommonsFile,
  HouseholdId,
  MemberId,
  type McpScope,
  type PhotoCandidate,
  PixabayPhotoId,
  PhotoRef,
  type PhotoSourceName,
  RecipeContent,
  RecipeId,
  ServiceCause
} from "@refood/domain"
import { PhotoSearch, SourceUnavailable } from "@refood/importer"
import { Duration, Effect, FileSystem, Layer, Option, Path, Match, Schema } from "effect"
import { SqlClient } from "effect/sql"
import sharp from "sharp"
import { hasTestDatabase, TestDatabase } from "../../db/test/support/TestDatabase.ts"
import { HouseholdData, McpTools, MediaSettings, MediaStore, RecipePhotos, type ToolResult } from "../src/index.ts"
import { fakeServices, makeWorld } from "./support/Fakes.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const away = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a02")
const olia = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a11"), householdId: home }
const stranger = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a12"), householdId: away }

const soup = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})

/** What the fake sources hold, changed by each test. */
const sources: {
  readonly files: readonly string[]
  silent: readonly PhotoSourceName[]
  down: boolean
  searched: string[]
  downloads: number
} = {
  files: ["Borscht 1.jpg", "Borscht 2.jpg", "Unrelated.jpg"],
  silent: [],
  down: false,
  searched: [],
  downloads: 0
}

const ref = (file: string) => PhotoRef.cases.Commons.make({ file: CommonsFile.make(file) })

const candidate = (file: string): PhotoCandidate => ({
  ref: ref(file),
  title: file,
  thumbnailUrl: `https://upload.wikimedia.org/${file}`,
  imageUrl: `https://upload.wikimedia.org/${file}`,
  credit: { license: "CC-BY", sourceUrl: `https://commons.wikimedia.org/wiki/File:${file}`, author: "Test Author" }
})

const pixabayRef = PhotoRef.cases.Pixabay.make({ photoId: PixabayPhotoId.make(11) })
const pixabayPage = "https://pixabay.com/photos/invented-11/"
const pixabayPhoto: PhotoCandidate = {
  ref: pixabayRef,
  title: "Borscht",
  thumbnailUrl: "https://pixabay.com/get/web_640.jpg",
  imageUrl: "https://pixabay.com/get/large_1280.jpg",
  credit: { license: "Pixabay", sourceUrl: pixabayPage, author: "Invented Photographer" }
}

const FakeSearch = Layer.effect(
  PhotoSearch,
  Effect.map(
    Effect.promise(() =>
      sharp({ create: { width: 8, height: 8, channels: 3, background: "red" } })
        .jpeg()
        .toBuffer()
    ),
    (bytes) =>
      PhotoSearch.of({
        find: (dish) =>
          Effect.sync(() => {
            sources.searched.push(dish.title)
            return {
              candidates: sources.files.map(candidate),
              fitting: sources.files.map(candidate),
              unavailable: sources.silent,
              englishOnly: [],
              retryAfter: Duration.zero
            }
          }),
        resolve: (wanted) =>
          sources.down
            ? Effect.fail(
                new SourceUnavailable({
                  source: "wikimediaCommons",
                  reason: "status-503",
                  outage: ServiceCause.cases.Broken.make({}),
                  cause: "test"
                })
              )
            : Effect.sync(() =>
                Match.valueTags(wanted, {
                  Commons: ({ file }) =>
                    sources.files.includes(file) ? Option.some(candidate(file)) : Option.none<PhotoCandidate>(),
                  Openverse: () => Option.none<PhotoCandidate>(),
                  Pixabay: () => Option.some(pixabayPhoto)
                })
              ),
        preview: () => Effect.succeedNone,
        download: () =>
          Effect.sync(() => {
            sources.downloads += 1
            return new Uint8Array(bytes)
          })
      })
  )
)

const Media = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const root = yield* fs.makeTempDirectoryScoped()
    const settings = Layer.succeed(MediaSettings, { root, maxImageBytes: 1_000_000 })
    return Layer.merge(settings, MediaStore.layer.pipe(Layer.provide([settings, Path.layer])))
  })
).pipe(Layer.provide(NodeFileSystem.layer))

const Tools = McpTools.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      fakeServices(makeWorld()),
      HouseholdData.layer,
      RecipePhotos.layer.pipe(Layer.provide([FakeSearch, Media]))
    )
  )
)

const scoped = Layer.succeed(HouseholdScope, olia)

const Refused = Schema.Struct({ error: Schema.String, message: Schema.String })
const errorOf = (result: ToolResult) =>
  result.isError ? Schema.decodeUnknownSync(Refused)(result.content).error : "none"

const Offers = Schema.Struct({
  data: Schema.Struct({
    basedOn: Schema.String,
    offers: Schema.Array(
      Schema.Struct({ photo: PhotoRef, license: Schema.String, author: Schema.String, sourceUrl: Schema.String })
    ),
    unavailable: Schema.Array(Schema.String)
  })
})
const offersOf = (result: ToolResult) => Schema.decodeUnknownSync(Offers)(result.content).data
const filesOf = (result: ToolResult) =>
  offersOf(result).offers.map(({ photo }) =>
    Match.valueTags(photo, {
      Commons: ({ file }) => file,
      Openverse: ({ imageId }) => imageId,
      Pixabay: ({ photoId }) => photoId.toString()
    })
  )

const call = (name: string, input: unknown, member = olia, scopes: readonly McpScope[] = ["recipes:write"]) =>
  Effect.flatMap(McpTools, (tools) => tools.call(member, scopes, name, input))
const find = (input: object) =>
  call("find_recipe_photos", { dishName: { en: "borscht" }, ...input }, olia, ["recipes:read"])

/** One agent turn that sets a photo, with its AgentCheckpoint. */
const setInTurn = (id: RecipeId, file: string) =>
  Effect.gen(function* () {
    const recipe = yield* (yield* RecipeRepository).get(id)
    const tools = yield* McpTools
    return yield* tools.turn(olia, (session) =>
      Effect.gen(function* () {
        const result = yield* session.call("set_recipe_photo", { id, basedOn: recipe.revisionId, photo: ref(file) })
        return { result, checkpoint: Option.getOrThrow(yield* session.recorded) }
      })
    )
  })

const create = Effect.gen(function* () {
  const recipes = yield* RecipeRepository
  return yield* recipes
    .create(soup)
    .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
})

const sourceUrlOf = (id: RecipeId) =>
  Effect.map(
    Effect.flatMap(RecipeRepository, (recipes) => recipes.get(id)),
    (recipe) => Option.map(recipe.image, (image) => String(image.sourceUrl))
  )

const stored = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ count: number }>`SELECT count(*)::int AS count FROM media`
  return rows[0]?.count
})

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home'), (${away}, 'Away')`
  yield* sql`
    INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
    VALUES (${olia.memberId}, ${home}, 'invented-one', 'Оля', 'uk'),
      (${stranger.memberId}, ${away}, 'invented-two', 'Sam', 'en')
  `
})

describe.skipIf(!hasTestDatabase)("the chef's photo tools", () => {
  layer(
    Layer.mergeAll(
      Tools,
      RecipeRepositoryLive.pipe(Layer.provide(scoped)),
      CheckpointRepositoryLive.pipe(Layer.provide(scoped))
    ).pipe(Layer.provideMerge(TestDatabase)),
    { excludeTestServices: true }
  )((it) => {
    it.effect("set up two Households", () => seed)

    it.effect("offer only photos of the dish, with their credit, and name the sources that did not answer", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        sources.silent = ["openverse"]
        const result = yield* find({ id: recipe.id })
        sources.silent = []
        assert.isTrue(result.untrusted)
        const { basedOn, offers, unavailable } = offersOf(result)
        assert.strictEqual(basedOn, recipe.revisionId)
        assert.deepStrictEqual(unavailable, ["openverse"])
        assert.deepStrictEqual(
          offers.map(({ license, author }) => [license, author]),
          [
            ["CC-BY", "Test Author"],
            ["CC-BY", "Test Author"]
          ]
        )
        assert.deepStrictEqual(filesOf(result), ["Borscht 1.jpg", "Borscht 2.jpg"])
      })
    )

    it.effect("search by the Member's words, or by the plain name", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        sources.searched = []
        yield* find({ id: recipe.id })
        const byWords = yield* find({ id: recipe.id, query: "unrelated" })
        assert.deepStrictEqual(sources.searched, ["Борщ", "unrelated"])
        assert.deepStrictEqual(filesOf(byWords), ["Unrelated.jpg"])
      })
    )

    it.effect("append a revision with the credit, and Undo restores the earlier photo or none", () =>
      Effect.gen(function* () {
        const { id } = yield* create
        const checkpoints = yield* CheckpointRepository
        const only = yield* setInTurn(id, "Borscht 1.jpg")
        yield* checkpoints.undo(only.checkpoint)
        assert.deepStrictEqual(yield* sourceUrlOf(id), Option.none())

        const first = yield* setInTurn(id, "Borscht 1.jpg")
        assert.isFalse(first.result.isError)
        assert.deepStrictEqual(
          first.result.cards.map((card) => card._tag === "Recipe" && Option.isSome(card.photo)),
          [true]
        )
        const second = yield* setInTurn(id, "Borscht 2.jpg")
        const recipes = yield* RecipeRepository
        const after = yield* recipes.get(id)
        assert.strictEqual(after.revisionNumber, 5)
        const image = Option.getOrThrow(after.image)
        assert.strictEqual(image.license, "CC-BY")
        assert.strictEqual(String(image.author), "Test Author")

        // Neither the photo it has nor one it had, nor one the Member turned down, is offered.
        assert.deepStrictEqual(filesOf(yield* find({ id })), [])
        yield* checkpoints.undo(second.checkpoint)
        assert.include(Option.getOrThrow(yield* sourceUrlOf(id)), "Borscht 1.jpg")
      })
    )

    it.effect("keep a Pixabay photo and its credit through a new revision and a restore", () =>
      Effect.gen(function* () {
        const { id, revisionId: unpictured } = yield* create
        const recipes = yield* RecipeRepository
        const current = Effect.map(recipes.get(id), (recipe) => ({
          revisionId: recipe.revisionId,
          image: Option.map(recipe.image, ({ source, license, sourceUrl, author }) => ({
            source,
            license,
            sourceUrl: String(sourceUrl),
            author: String(author)
          }))
        }))
        const credited = Option.some({
          source: "pixabay" as const,
          license: "Pixabay" as const,
          sourceUrl: pixabayPage,
          author: "Invented Photographer"
        })

        const set = yield* call("set_recipe_photo", { id, basedOn: unpictured, photo: pixabayRef })
        assert.strictEqual(errorOf(set), "none")
        const pictured = yield* current
        assert.deepStrictEqual(pictured.image, credited)

        const content = { ...soup, servings: 6 }
        assert.strictEqual(errorOf(yield* call("update_recipe", { id, basedOn: pictured.revisionId, content })), "none")
        assert.deepStrictEqual((yield* current).image, credited)

        const restore = (revisionId: string) =>
          Effect.flatMap(current, (now) => call("restore_recipe_revision", { id, revisionId, basedOn: now.revisionId }))
        assert.strictEqual(errorOf(yield* restore(unpictured)), "none")
        assert.deepStrictEqual((yield* current).image, Option.none())
        assert.strictEqual(errorOf(yield* restore(pictured.revisionId)), "none")
        assert.deepStrictEqual((yield* current).image, credited)
      })
    )

    it.effect("offer each photo with its page for the credit, and no image address", () =>
      Effect.gen(function* () {
        const { id } = yield* create
        const result = yield* find({ id })
        assert.deepStrictEqual(
          offersOf(result).offers.map(({ sourceUrl }) => sourceUrl),
          ["Borscht 1.jpg", "Borscht 2.jpg"].map((file) => `https://commons.wikimedia.org/wiki/File:${file}`)
        )
        assert.notInclude(JSON.stringify(result.content), "upload.wikimedia.org")
      })
    )

    it.effect("leave out the photos the Member turned down", () =>
      Effect.gen(function* () {
        const { id } = yield* create
        assert.deepStrictEqual(filesOf(yield* find({ id, without: [ref("Borscht 1.jpg")] })), ["Borscht 2.jpg"])
      })
    )

    it.effect("refuse a revision that is no longer current, before anything is downloaded", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        yield* (yield* RecipeRepository)
          .revise(recipe.id, recipe.revisionId, soup)
          .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
        const downloads = sources.downloads
        const result = yield* call("set_recipe_photo", {
          id: recipe.id,
          basedOn: recipe.revisionId,
          photo: ref("Borscht 1.jpg")
        })
        assert.strictEqual(errorOf(result), "RevisionConflict")
        assert.strictEqual(sources.downloads, downloads)
      })
    )

    it.effect("refuse a photo that is gone or refused, or whose source does not answer", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        const input = { id: recipe.id, basedOn: recipe.revisionId }
        const before = yield* stored
        assert.strictEqual(
          errorOf(yield* call("set_recipe_photo", { ...input, photo: ref("Gone.jpg") })),
          "PhotoNotFound"
        )
        sources.down = true
        const busy = yield* call("set_recipe_photo", { ...input, photo: ref("Borscht 1.jpg") })
        sources.down = false
        assert.strictEqual(errorOf(busy), "PhotoSourceUnavailable")
        assert.strictEqual(yield* stored, before)
        assert.deepStrictEqual(yield* sourceUrlOf(recipe.id), Option.none())
      })
    )

    it.effect("neither read nor change another Household's Recipe", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        const downloads = sources.downloads
        assert.strictEqual(
          errorOf(yield* call("find_recipe_photos", { id: recipe.id }, stranger, ["recipes:read"])),
          "NotFound"
        )
        const input = { id: recipe.id, basedOn: recipe.revisionId, photo: ref("Borscht 1.jpg") }
        assert.strictEqual(errorOf(yield* call("set_recipe_photo", input, stranger)), "NotFound")
        assert.strictEqual(sources.downloads, downloads)
      })
    )

    it.effect("need the scope to read for finding and to write for setting", () =>
      Effect.gen(function* () {
        const recipe = yield* create
        const input = { id: recipe.id, basedOn: recipe.revisionId, photo: ref("Borscht 1.jpg") }
        assert.notStrictEqual(errorOf(yield* call("set_recipe_photo", input, olia, ["recipes:read"])), "none")
        assert.notStrictEqual(errorOf(yield* call("find_recipe_photos", { id: recipe.id }, olia, [])), "none")
      })
    )
  })
})
