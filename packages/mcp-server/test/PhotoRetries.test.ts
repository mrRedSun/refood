import { NodeFileSystem } from "@effect/platform-node"
import { assert, describe, layer } from "@effect/vitest"
import {
  ChangeContext,
  ChatThreadRepository,
  ChatThreadRepositoryLive,
  ChatThreadStoreLive,
  CheckpointRepository,
  CheckpointRepositoryLive,
  HouseholdScope,
  PhotoLookupStore,
  PhotoLookupStoreLive,
  PhotoSourceAnswersLive,
  PhotoSourcePausesLive,
  RecipeRepository,
  RecipeRepositoryLive,
  SuggestionStore,
  SuggestionStoreLive
} from "@refood/db"
import {
  ChatCardId,
  type ChatThread,
  ChatThreadStore,
  DishPhotos,
  HouseholdId,
  MediaId,
  MemberId,
  PhotoTarget,
  RecipeContent,
  type RecipeId,
  type RecipeImage,
  type RecipeRevisionId,
  ToolCard
} from "@refood/domain"
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "@refood/importer"
import { DateTime, Effect, FileSystem, Layer, Option, Path, Redacted, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { SqlClient } from "effect/sql"
import { randomUUID } from "node:crypto"
import sharp from "sharp"
import { hasTestDatabase, TestDatabase } from "../../db/test/support/TestDatabase.ts"
import { DishPhotosLive, MediaSettings, MediaStore, retryDuePhotos } from "../src/index.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const olia = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a11"), householdId: home }

const soup = Schema.decodeUnknownSync(RecipeContent)({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [],
  steps: []
})

/** How the fake sources behave, changed by each test. */
let sources: "busy" | "answering" | "empty" = "busy"
let requests = 0
/** Whether the sources know a second file, and the first one is mostly a white border. */
let firstIsBordered = false

/** The files the sources know instead, when a test sets them. */
let otherFiles: readonly string[] = []

const files = () => {
  if (otherFiles.length > 0) return otherFiles
  return firstIsBordered ? ["Borscht.jpg", "Borscht again.jpg"] : ["Borscht.jpg"]
}

/** What Pixabay's heading says of its one photo; empty, it has none to answer. */
let pixabayHeading = ""

/** The requests that went to Pixabay. */
let pixabayRequests = 0

const pixabayFound = () => ({
  hits:
    pixabayHeading === ""
      ? []
      : [
          {
            id: 11,
            imageWidth: 4000,
            imageHeight: 3000,
            pageURL: "https://pixabay.com/photos/invented-11/",
            user: "Invented Photographer",
            heading: pixabayHeading,
            webformatURL: "https://pixabay.com/get/invented-web_640.jpg",
            largeImageURL: "https://pixabay.com/get/invented-large_1280.jpg"
          }
        ]
})

const found = (url: URL): unknown => {
  if (url.hostname === "pixabay.com") {
    pixabayRequests += 1
    return pixabayFound()
  }
  if (sources === "empty") return {}
  if (url.hostname === "uk.wikipedia.org") {
    return {
      query: {
        pages: files().map((file, index) => ({ title: "Борщ", index: index + 1, pageimage: file }))
      }
    }
  }
  if (url.hostname !== "commons.wikimedia.org" || !url.searchParams.has("titles")) return {}
  return {
    query: {
      pages: files().map((file) => ({
        title: `File:${file}`,
        imageinfo: [
          {
            url: `https://upload.wikimedia.org/wikipedia/commons/a/a7/${file}`,
            descriptionurl: `https://commons.wikimedia.org/wiki/File:${file}`,
            mime: "image/jpeg",
            extmetadata: { License: { value: "cc0" } }
          }
        ]
      }))
    }
  }
}

const FakeSources = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) =>
    Effect.sync(() => {
      requests += 1
      // A wait longer than a source's time, so it is not asked again within the lookup.
      const response =
        sources === "busy" && url.hostname !== "api.openverse.org"
          ? new Response("", { status: 503, headers: { "retry-after": "30" } })
          : new Response(JSON.stringify(url.hostname === "api.openverse.org" ? { results: [] } : found(url)))
      return HttpClientResponse.fromWeb(request, response)
    })
  )
)

const red = { create: { width: 8, height: 8, channels: 3 as const, background: "red" } }

const FakeFetcher = Layer.effect(
  GuardedFetch,
  Effect.map(
    Effect.promise(async () => ({
      plain: await sharp(red).jpeg().toBuffer(),
      bordered: await sharp(red).extend({ top: 8, background: "white" }).jpeg().toBuffer()
    })),
    (images) =>
      GuardedFetch.of({
        get: (url) =>
          Effect.succeed({
            url: new URL(url),
            contentType: "image/jpeg",
            charset: undefined,
            body: new Uint8Array(firstIsBordered && url.endsWith("/Borscht.jpg") ? images.bordered : images.plain)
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

/** The photo services as one process has them. Building them afresh is a restart. */
const Photos = Layer.fresh(
  DishPhotosLive.pipe(
    Layer.provideMerge(PhotoLookupStoreLive),
    Layer.provideMerge(
      PhotoSearch.layer.pipe(
        Layer.provide([
          FakeSources,
          FakeFetcher,
          PhotoSourcePausesLive,
          PhotoSourceAnswersLive,
          Layer.succeed(PhotoSearchSettings, {
            userAgent: "refood-test",
            theMealDbKey: Option.none(),
            openverse: Option.none(),
            pixabayKey: Option.some(Redacted.make("invented-pixabay-key"))
          })
        ])
      )
    ),
    Layer.provideMerge(Media)
  )
)

const scoped = Layer.succeed(HouseholdScope, olia)

const find = (target: PhotoTarget) =>
  Effect.flatMap(DishPhotos, (photos) => photos.find(olia, { title: "Борщ" }, target)).pipe(Effect.provide(Photos))

/** Makes every kept lookup due, then lets a newly started process take them up. */
const retry = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`UPDATE photo_lookups SET due_at = now() - interval '1 minute'`
  yield* Effect.flatMap(retryDuePhotos, (run) => run).pipe(Effect.provide(Photos))
})

const waiting = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ count: number }>`SELECT count(*)::int AS count FROM photo_lookups`
  return rows[0]?.count
})

/** Another suggestion's card in the same thread. */
const besideCard = (threadId: ChatThread["id"]) =>
  Effect.gen(function* () {
    const store = yield* ChatThreadStore
    const id = ChatCardId.make(randomUUID())
    const card = ToolCard.cases.Suggestion.make({ content: soup, photo: Option.none(), savedAs: Option.none() })
    yield* store.showCard(olia, threadId, { id, card })
    return { id, target: PhotoTarget.cases.Card.make({ cardId: id }), threadId, card }
  })

/** A suggestion's card, shown in a thread of its own. */
const suggestion = Effect.gen(function* () {
  const threads = yield* ChatThreadRepository
  const thread = yield* threads.createNew(olia)
  return yield* besideCard(thread.id)
})

const cardPhoto = (cardId: ChatCardId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      photo: string | null
    }>`SELECT card->>'photo' AS photo FROM chat_cards WHERE id = ${cardId}`
    return Option.fromNullishOr(rows[0]?.photo)
  })

/** A Recipe the chef saved, in a closed AgentCheckpoint. */
const chefSaved = Effect.gen(function* () {
  const recipes = yield* RecipeRepository
  const checkpoints = yield* CheckpointRepository
  const checkpoint = yield* checkpoints.open
  const recipe = yield* recipes
    .create(soup)
    .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.some(checkpoint), origin: "chef" }))
  yield* checkpoints.close(checkpoint, Option.none())
  return {
    recipe,
    checkpoint,
    target: PhotoTarget.cases.Recipe.make({ recipeId: recipe.id, revisionId: recipe.revisionId })
  }
})

/** A Recipe a Member wrote in the app, in no AgentCheckpoint. */
const written = Effect.flatMap(RecipeRepository, (recipes) =>
  recipes.create(soup).pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
)

const recipeTarget = (recipe: { readonly id: RecipeId; readonly revisionId: RecipeRevisionId }) =>
  PhotoTarget.cases.Recipe.make({ recipeId: recipe.id, revisionId: recipe.revisionId })

const lookups = <A>(use: (store: PhotoLookupStore["Service"]) => Effect.Effect<A>) =>
  Effect.flatMap(PhotoLookupStore, use).pipe(Effect.provide(PhotoLookupStoreLive))

/** How many checkpoint entries name the Recipe. */
const entriesFor = (id: RecipeId) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ count: number }>`
      SELECT count(*)::int AS count FROM checkpoint_entries WHERE aggregate_id = ${id}
    `
    return rows[0]?.count
  })

const seed = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home')`
  yield* sql`
    INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
    VALUES (${olia.memberId}, ${home}, 'invented-subject', 'Оля', 'uk')
  `
})

describe.skipIf(!hasTestDatabase)("dish photos that are tried again", () => {
  layer(
    Layer.mergeAll(
      ChatThreadStoreLive,
      ChatThreadRepositoryLive,
      SuggestionStoreLive,
      RecipeRepositoryLive.pipe(Layer.provide(scoped)),
      CheckpointRepositoryLive.pipe(Layer.provide(scoped))
    ).pipe(Layer.provideMerge(TestDatabase)),
    // The database and the sources' pauses run on the real clock.
    { excludeTestServices: true }
  )((it) => {
    it.effect("set up a Household", () => seed)

    it.effect("fill the card and the Recipe saved from it, after a restart, once the sources answer", () =>
      Effect.gen(function* () {
        const { id, target } = yield* suggestion
        sources = "busy"
        assert.deepStrictEqual(yield* find(target), Option.none())
        assert.strictEqual(yield* waiting, 1)
        const saved = yield* (yield* SuggestionStore).save(olia, id)

        // Not yet due: nothing is asked.
        const before = requests
        yield* Effect.flatMap(retryDuePhotos, (run) => run).pipe(Effect.provide(Photos))
        assert.strictEqual(requests, before)

        sources = "answering"
        yield* retry
        assert.isTrue(Option.isSome(yield* cardPhoto(id)))
        const after = yield* (yield* RecipeRepository).get(saved.recipe.id)
        assert.strictEqual(after.revisionNumber, 2)
        assert.isTrue(Option.isSome(after.image))
        assert.strictEqual(yield* waiting, 0)
      })
    )

    for (const [heading, dish, taken] of [
      ["Bowl of borscht Photo", "borscht", true],
      ["Wooden table Photo", "green borscht", false]
    ] as const) {
      it.effect(`give a dish only Pixabay has "${heading}": ${taken ? "its photo" : "nothing"}`, () =>
        Effect.gen(function* () {
          sources = "empty"
          pixabayHeading = heading
          const before = pixabayRequests
          const search = (target: PhotoTarget) =>
            Effect.flatMap(DishPhotos, (photos) => photos.find(olia, { title: "Борщ", en: dish }, target)).pipe(
              Effect.provide(Photos)
            )

          const image = yield* search((yield* suggestion).target)
          // Another process, as after a restart, takes the answer the first one kept.
          const again = yield* search((yield* suggestion).target)
          pixabayHeading = ""

          assert.strictEqual(pixabayRequests, before + 1)
          assert.strictEqual(Option.isSome(again), taken)
          assert.deepStrictEqual(
            Option.map(image, ({ source, license, author, sourceUrl }) => [
              source,
              license,
              String(author),
              String(sourceUrl)
            ]),
            taken
              ? Option.some(["pixabay", "Pixabay", "Invented Photographer", "https://pixabay.com/photos/invented-11/"])
              : Option.none()
          )
        })
      )
    }

    /** The source page of the photo a lookup found, and that photo put on its card as a turn does. */
    const shownBy = (card: Effect.Success<typeof suggestion>, image: Option.Option<RecipeImage>) =>
      Effect.gen(function* () {
        const store = yield* ChatThreadStore
        yield* store.showCard(olia, card.threadId, { id: card.id, card: { ...card.card, photo: image } })
        return pageOf(image)
      })
    const pageOf = (image: Option.Option<RecipeImage>) =>
      Option.match(image, {
        onNone: () => null,
        onSome: ({ sourceUrl }) => (typeof sourceUrl === "string" ? sourceUrl : Option.getOrNull(sourceUrl))
      })
    const page = (file: string) => `https://commons.wikimedia.org/wiki/File:${file}`

    it.effect("give a dish another photo than one a Recipe or card already shows, while there is one", () =>
      Effect.gen(function* () {
        sources = "answering"
        otherFiles = ["One.jpg", "Two.jpg"]
        const first = yield* suggestion
        assert.strictEqual(yield* shownBy(first, yield* find(first.target)), page("One.jpg"))
        // Its own card's photo does not count against it.
        assert.strictEqual(pageOf(yield* find(first.target)), page("One.jpg"))
        // A card of another thread is not seen beside it until it is a Recipe.
        assert.strictEqual(pageOf(yield* find((yield* suggestion).target)), page("One.jpg"))

        const beside = yield* besideCard(first.threadId)
        assert.strictEqual(yield* shownBy(beside, yield* find(beside.target)), page("Two.jpg"))
        // With both shown in the thread there is no other, so one of them is given.
        const last = yield* besideCard(first.threadId)
        assert.strictEqual(pageOf(yield* find(last.target)), page("One.jpg"))

        yield* (yield* SuggestionStore).save(olia, first.id)
        assert.strictEqual(pageOf(yield* find((yield* suggestion).target)), page("Two.jpg"))
      }).pipe(Effect.ensuring(Effect.sync(() => (otherFiles = []))))
    )

    it.effect("give two dishes looked up at once different photos", () =>
      Effect.gen(function* () {
        sources = "answering"
        otherFiles = ["Three.jpg", "Four.jpg"]
        const targets = [(yield* suggestion).target, (yield* suggestion).target]
        const images = yield* Effect.flatMap(DishPhotos, (photos) =>
          Effect.forEach(targets, (target) => photos.find(olia, { title: "Борщ" }, target), { concurrency: 2 })
        ).pipe(Effect.provide(Photos))
        assert.sameMembers(images.map(pageOf), [page("Three.jpg"), page("Four.jpg")])
      }).pipe(Effect.ensuring(Effect.sync(() => (otherFiles = []))))
    )

    it.effect("pass over a photo that is mostly border for the next one", () =>
      Effect.gen(function* () {
        const { target } = yield* suggestion
        sources = "answering"
        firstIsBordered = true

        const image = yield* find(target).pipe(Effect.ensuring(Effect.sync(() => (firstIsBordered = false))))

        assert.include(JSON.stringify(Option.getOrNull(image)), "again.jpg")
      })
    )

    it.effect("give a Recipe the chef saved its photo, on its card too", () =>
      Effect.gen(function* () {
        const { recipe, target } = yield* chefSaved
        const { threadId } = yield* suggestion
        const cardId = ChatCardId.make(randomUUID())
        yield* (yield* ChatThreadStore).showCard(olia, threadId, {
          id: cardId,
          card: ToolCard.cases.Recipe.make({
            recipeId: recipe.id,
            revisionId: recipe.revisionId,
            content: soup,
            photo: Option.none()
          })
        })
        sources = "busy"
        yield* find(target)
        sources = "answering"
        yield* retry
        const after = yield* (yield* RecipeRepository).get(recipe.id)
        assert.isTrue(Option.isSome(after.image))
        assert.isTrue(Option.isSome(yield* cardPhoto(cardId)))
      })
    )

    it.effect("leave a Recipe edited or deleted meanwhile as it is, and ask nothing", () =>
      Effect.gen(function* () {
        const recipes = yield* RecipeRepository
        const edited = yield* chefSaved
        const deleted = yield* chefSaved
        sources = "busy"
        yield* find(edited.target)
        yield* find(deleted.target)
        const byHand = Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" })
        yield* byHand(recipes.revise(edited.recipe.id, edited.recipe.revisionId, { ...soup, servings: soup.servings }))
        yield* byHand(recipes.remove(deleted.recipe.id, deleted.recipe.version))

        sources = "answering"
        const before = requests
        yield* retry
        assert.strictEqual(requests, before)
        assert.deepStrictEqual((yield* recipes.get(edited.recipe.id)).image, Option.none())
        assert.strictEqual(yield* waiting, 0)
      })
    )

    it.effect("never replace a photo set by hand meanwhile", () =>
      Effect.gen(function* () {
        const recipes = yield* RecipeRepository
        const { id, target } = yield* suggestion
        sources = "busy"
        yield* find(target)
        const saved = yield* (yield* SuggestionStore).save(olia, id)
        const own: RecipeImage = {
          mediaId: MediaId.make(randomUUID()),
          source: "upload",
          license: "uploaded",
          sourceUrl: Option.none(),
          author: Option.none()
        }
        yield* recipes
          .revise(saved.recipe.id, saved.recipe.revisionId, saved.recipe.content, Option.some(own))
          .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
        // Setting it closes the card's lookup at once.
        assert.strictEqual(yield* waiting, 0)

        sources = "answering"
        yield* retry
        assert.deepStrictEqual((yield* recipes.get(saved.recipe.id)).image, Option.some(own))
        assert.deepStrictEqual(yield* cardPhoto(id), Option.none())
        assert.strictEqual(yield* waiting, 0)
      })
    )

    it.effect("reach the Recipe a turn saved, once the turn's checkpoint closes, and one Undo takes both", () =>
      Effect.gen(function* () {
        const { id, card } = yield* suggestion
        const checkpoints = yield* CheckpointRepository
        const suggestions = yield* SuggestionStore
        const recipes = yield* RecipeRepository
        const threads = yield* ChatThreadRepository
        const store = yield* ChatThreadStore
        const checkpoint = yield* checkpoints.open
        const thread = yield* threads.createNew(olia)
        const elsewhere = {
          thread: Option.some(thread.id),
          checkpoint: Option.some(checkpoint),
          origin: "chef" as const
        }
        assert.strictEqual((yield* Effect.flip(suggestions.save(olia, id, elsewhere)))._tag, "SuggestionNotFound")
        const { recipe } = yield* suggestions.save(olia, id, {
          thread: Option.none(),
          checkpoint: Option.some(checkpoint),
          origin: "chef"
        })
        const found: RecipeImage = {
          mediaId: MediaId.make(randomUUID()),
          source: "upload",
          license: "uploaded",
          sourceUrl: Option.none(),
          author: Option.none()
        }
        const [own] = yield* (yield* SqlClient.SqlClient)<{ threadId: ChatThread["id"] }>`
          SELECT thread_id AS "threadId" FROM chat_cards WHERE id = ${id}
        `
        yield* store.showCard(olia, own?.threadId ?? thread.id, { id, card: { ...card, photo: Option.some(found) } })
        assert.deepStrictEqual((yield* recipes.get(recipe.id)).image, Option.none())

        yield* checkpoints.close(checkpoint, Option.none())
        yield* suggestions.attachPhotos(olia, checkpoint)
        assert.deepStrictEqual((yield* recipes.get(recipe.id)).image, Option.some(found))
        yield* checkpoints.undo(checkpoint)
        assert.strictEqual((yield* Effect.flip(recipes.get(recipe.id)))._tag, "NotFound")
      })
    )

    it.effect("keep no lookup for another Household's card", () =>
      Effect.gen(function* () {
        const { id } = yield* suggestion
        const stranger = { memberId: olia.memberId, householdId: HouseholdId.make(randomUUID()) }
        const now = yield* DateTime.now
        const kept = yield* Effect.flatMap(PhotoLookupStore, (lookups) =>
          lookups.open({
            viewer: stranger,
            target: PhotoTarget.cases.Card.make({ cardId: id }),
            dish: { title: "Борщ" },
            now,
            due: now
          })
        ).pipe(Effect.provide(PhotoLookupStoreLive))
        assert.deepStrictEqual(kept, Option.none())
        assert.strictEqual(yield* waiting, 0)
      })
    )

    it.effect("do not repeat a lookup that every source answered with nothing", () =>
      Effect.gen(function* () {
        const { target } = yield* suggestion
        sources = "empty"
        yield* find(target)
        assert.strictEqual(yield* waiting, 0)
      })
    )

    it.effect("give up after a bounded number of tries", () =>
      Effect.gen(function* () {
        const { target } = yield* suggestion
        sources = "busy"
        yield* find(target)
        for (let tries = 1; tries < 6; tries++) {
          yield* retry
          assert.strictEqual(yield* waiting, 1, tries.toString())
        }
        yield* retry
        assert.strictEqual(yield* waiting, 0)
      })
    )

    it.effect("give a Recipe a Member opened the photo found for it, as their own change", () =>
      Effect.gen(function* () {
        const recipe = yield* written
        sources = "answering"
        const found = yield* find(recipeTarget(recipe))
        assert.isTrue(Option.isSome(found))
        const given = yield* lookups((store) =>
          store.give(olia, recipe.id, recipe.revisionId, Option.getOrThrow(found))
        )
        assert.isTrue(given)
        const after = yield* (yield* RecipeRepository).get(recipe.id)
        assert.strictEqual(after.revisionNumber, 2)
        assert.isTrue(Option.isSome(after.image))
        assert.strictEqual(yield* entriesFor(recipe.id), 0)
        assert.isFalse(yield* lookups((store) => store.heldFor(olia, recipe.id)))
      })
    )

    it.effect("leave a Recipe changed meanwhile as the Member changed it", () =>
      Effect.gen(function* () {
        const recipe = yield* written
        sources = "answering"
        const found = Option.getOrThrow(yield* find(recipeTarget(recipe)))
        yield* (yield* RecipeRepository)
          .revise(recipe.id, recipe.revisionId, { ...soup, title: "Борщ зелений" })
          .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))
        assert.isFalse(yield* lookups((store) => store.give(olia, recipe.id, recipe.revisionId, found)))
        const after = yield* (yield* RecipeRepository).get(recipe.id)
        assert.strictEqual(after.content.title, "Борщ зелений")
        assert.isTrue(Option.isNone(after.image))
      })
    )

    it.effect("look for a Recipe that got nothing no more that day, and let it go after", () =>
      Effect.gen(function* () {
        const recipe = yield* written
        sources = "empty"
        assert.deepStrictEqual(yield* find(recipeTarget(recipe)), Option.none())
        assert.isTrue(yield* lookups((store) => store.heldFor(olia, recipe.id)))
        // A day on, the job lets it go without asking any source.
        const before = requests
        yield* retry
        assert.strictEqual(requests, before)
        assert.isFalse(yield* lookups((store) => store.heldFor(olia, recipe.id)))
      })
    )

    it.effect("give a Member's Recipe the photo a busy source had later, as their own change", () =>
      Effect.gen(function* () {
        const recipe = yield* written
        sources = "busy"
        assert.deepStrictEqual(yield* find(recipeTarget(recipe)), Option.none())
        assert.isTrue(yield* lookups((store) => store.heldFor(olia, recipe.id)))
        sources = "answering"
        yield* retry
        const after = yield* (yield* RecipeRepository).get(recipe.id)
        assert.isTrue(Option.isSome(after.image))
        assert.strictEqual(yield* entriesFor(recipe.id), 0)
      })
    )
  })
})
