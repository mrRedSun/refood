import { assert, describe, it } from "@effect/vitest"
import { NodeServices } from "@effect/platform-node"
import {
  ChangeContext,
  HouseholdScope,
  HouseholdRepository,
  HouseholdRepositoryLive,
  MemberRepository,
  MemberRepositoryLive,
  RecipeRepository,
  RecipeRepositoryLive,
  TelegramLinkRepository
} from "@refood/db"
import { HouseholdId, type MemberId, RecipeContent } from "@refood/domain"
import { GuardedFetch } from "@refood/importer"
import { ConfigProvider, Duration, Effect, FileSystem, Layer, Option, Redacted, Schema, Stream } from "effect"
import { SecureRandom } from "effect/crypto"
import { FetchHttpClient, HttpClient, HttpClientResponse } from "effect/http"
import { SqlClient } from "effect/sql"
import { PgClient } from "@effect/sql-pg"
import { agentWith, BotServices } from "../src/App.ts"
import { Identity } from "../src/Poller.ts"
import { BotSettings } from "../src/Settings.ts"
import { callsTool, says, scriptedModel } from "./support/ScriptedModel.ts"
import { freshDatabase, hasTestDatabase } from "./support/TestDatabase.ts"
import { deliver, fakeTelegram, makeWorld, type World } from "./support/world.ts"
import { inThread, message, olena, tap } from "./support/updates.ts"

/** The bot with the real agent, tools and Postgres; Telegram and the model are fakes. */
const realBot = (
  world: World,
  url: string,
  mediaRoot: string,
  model: ReturnType<typeof scriptedModel>,
  { fetcher = GuardedFetch.layerLive, photoHttp = NoPhotoSources } = {}
) =>
  BotServices.pipe(
    Layer.provideMerge(Identity.layer),
    Layer.provideMerge(
      agentWith({
        model: model.layer,
        fetcher,
        silpoHttp: FetchHttpClient.layer,
        photoHttp
      })
    ),
    Layer.provideMerge(fakeTelegram(world)),
    Layer.provide(
      Layer.succeed(BotSettings, {
        token: Redacted.make("123:test"),
        apiUrl: "https://telegram.test",
        publicUrl: "https://refood.test",
        healthPort: 0
      })
    ),
    Layer.provide(NodeServices.layer),
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: { DATABASE_URL: url, MODEL_API_KEY: "test", REFOOD_MEDIA_DIR: mediaRoot } })
      )
    )
  )

/** Every photo source is out of reach, so a suggestion's card has no photo. */
const NoPhotoSources = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make(() => Effect.die(new Error("Photo sources are not part of this suite")))
)

/** Recorded answers: Wikimedia Commons holds one photo, and the other sources none. */
const OnePhotoSource = Layer.succeed(
  HttpClient.HttpClient,
  HttpClient.make((request, url) => {
    const commons = {
      query: {
        pages: [
          {
            title: "File:Borshch.jpg",
            index: 1,
            imageinfo: [
              {
                url: "https://upload.wikimedia.org/wikipedia/commons/a/a7/Borshch.jpg",
                descriptionurl: "https://commons.wikimedia.org/wiki/File:Borshch.jpg",
                mime: "image/jpeg",
                extmetadata: { License: { value: "cc-by-4.0" }, Artist: { value: "Test Author" } }
              }
            ]
          }
        ]
      }
    }
    const answer =
      url.hostname === "commons.wikimedia.org" ? commons : url.hostname === "api.openverse.org" ? { results: [] } : {}
    return Effect.succeed(HttpClientResponse.fromWeb(request, new Response(JSON.stringify(answer))))
  })
)

/** Downloads a one-pixel image from anywhere. */
const OnePixel = Layer.succeed(
  GuardedFetch,
  GuardedFetch.of({
    get: (url) =>
      Effect.succeed({
        url: new URL(url),
        contentType: "image/png",
        charset: undefined,
        body: new Uint8Array(
          Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
            "base64"
          )
        )
      })
  })
)

const database = (url: string) => PgClient.layer({ url: Redacted.make(url) })

/** A Member with a Household, as signing in to the web app makes them. */
const signUp = (url: string) =>
  Effect.gen(function* () {
    const members = yield* MemberRepository
    const households = yield* HouseholdRepository
    const member = yield* members.signIn({ subject: "olena", displayName: "Olena", locale: "en" })
    yield* households.create(member.id, "Home")
    return member.id
  }).pipe(
    Effect.provide(
      Layer.mergeAll(MemberRepositoryLive, HouseholdRepositoryLive).pipe(
        Layer.provide(Layer.merge(database(url), SecureRandom.layerWebCrypto))
      )
    )
  )

/** The arguments of a `suggest_recipe` call that meets the chef's standard. */
const suggestion = {
  title: "Buttered beets",
  locale: "en",
  servings: 2,
  description: "Sweet beets glazed in butter.",
  prepMinutes: 5,
  cookMinutes: 20,
  totalMinutes: 25,
  equipment: ["saucepan, 2 l"],
  ingredients: [{ name: "Beetroot", quantity: 400, unit: "g" }],
  steps: [
    {
      title: "Glaze",
      text: "Cook the beetroot until tender.",
      minutes: 20,
      doneWhen: "A knife goes through easily.",
      uses: [{ ingredient: "Beetroot", quantity: 400 }]
    }
  ],
  storage: "Keeps two days in the fridge."
}

/** Database and tool calls take real time, so the test waits for what it expects. */
const until = (condition: () => boolean, expected: string) =>
  Effect.gen(function* () {
    for (let waited = 0; !condition(); waited += 20) {
      if (waited > 10_000) {
        assert.fail(`Timed out waiting for ${expected}`)
      }
      yield* Effect.sleep(Duration.millis(20))
    }
  })

/** Sends /start and confirms the link, as the Member does in the web app. */
const linked = (world: World, memberId: MemberId) =>
  Effect.gen(function* () {
    const links = yield* TelegramLinkRepository
    yield* deliver(message(olena, "/start", inThread(5)))
    yield* until(() => world.posted.length === 1, "the linking reply")
    const first = world.posted[0]?.buttons[0]
    const href = first !== undefined && "url" in first ? first.url : ""
    yield* links.confirm(href.split("/").at(-1) ?? "", memberId)
  })

const answered = (world: World, text: string) =>
  until(() => world.posted.some((post) => post.text === text), `"${text}"`)

const buttonData = (world: World, label: string) => {
  const button = world.posted.flatMap((post) => post.buttons).find((each) => each.text === label)
  return button !== undefined && "data" in button ? button.data : assert.fail(`No ${label} button`)
}

describe.skipIf(!hasTestDatabase)("the bot on the real agent and database", () => {
  it.live("links, answers in the thread asked in, keeps threads apart, and undoes a change", () =>
    Effect.gen(function* () {
      const url = yield* freshDatabase
      const mediaRoot = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.makeTempDirectoryScoped({ prefix: "refood-bot-media-" })
      )
      const memberId = yield* signUp(url)
      const world = makeWorld()
      const model = scriptedModel()
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* linked(world, memberId)

        model.scripts.push(
          callsTool("update_kitchen_notes", {
            change: { _tag: "Add", text: "I am allergic to peanuts" }
          }),
          says("Noted, no peanuts.")
        )
        yield* deliver(message(olena, "Remember that I am allergic to peanuts.", inThread(5)))
        yield* answered(world, "Noted, no peanuts.\n\nKitchen note saved: I am allergic to peanuts")

        model.scripts.push(says("Borshch needs beetroot."))
        yield* deliver(message(olena, "What goes into borshch?", inThread(9)))
        yield* answered(world, "Borshch needs beetroot.")
        model.scripts.push(says("Yes, and dill."))
        yield* deliver(message(olena, "Anything else?", inThread(9)))
        yield* answered(world, "Yes, and dill.")

        // The second thread heard its own conversation and nothing of the first.
        const lastPrompt = model.prompts.at(-1) ?? ""
        assert.include(lastPrompt, "What goes into borshch?")
        assert.notInclude(lastPrompt, "Remember that I am allergic")
        const answers = world.posted.filter((post) => post.text.startsWith("Borshch") || post.text.startsWith("Noted"))
        assert.deepStrictEqual(
          answers.map((post) => post.threadId),
          [5, 9]
        )
        const threads = yield* sql`
          SELECT conversation_key FROM chat_threads WHERE deleted_at IS NULL ORDER BY conversation_key
        `
        assert.deepStrictEqual(
          threads.map((row) => row["conversation_key"]),
          ["telegram:111:5", "telegram:111:9"]
        )

        yield* deliver(tap(olena, buttonData(world, "Undo"), undefined, inThread(5)))
        yield* until(() => world.posted.some((post) => post.text === "Undone."), "the undo")
        const notes = yield* sql`SELECT id FROM kitchen_notes WHERE deleted_at IS NULL`
        assert.strictEqual(notes.length, 0)

        model.scripts.push(callsTool("suggest_recipe", suggestion), says("A quick one."))
        yield* deliver(message(olena, "What can I cook?", inThread(5)))
        yield* until(() => world.posted.some((post) => post.text.includes("Buttered beets")), "the suggestion")
        yield* deliver(tap(olena, buttonData(world, "Save recipe"), undefined, inThread(5)))
        yield* until(() => world.posted.some((post) => post.text === "Saved to your recipes."), "the save")
        const recipes = yield* sql`SELECT id FROM recipes WHERE deleted_at IS NULL`
        assert.strictEqual(recipes.length, 1)

        // Asked to save one itself, the chef sends its card without a Save button, and Undo.
        const before = world.posted.length
        model.scripts.push(
          callsTool("suggest_recipe", { ...suggestion, title: "Beet soup" }),
          Stream.suspend(() =>
            callsTool("save_suggestion", {
              cardId: /cardId \W*([0-9a-f-]{36})/u.exec(model.prompts.at(-1) ?? "")?.[1]
            })
          ),
          says("Saved.")
        )
        yield* deliver(message(olena, "Suggest a beet soup and save it.", inThread(5)))
        yield* until(() => world.posted.slice(before).some((post) => post.text.includes("Beet soup</b>")), "the card")
        const buttons = world.posted.slice(before).flatMap((post) => post.buttons.map((button) => button.text))
        assert.deepStrictEqual(buttons, ["Undo"])
        assert.strictEqual((yield* sql`SELECT id FROM recipes WHERE deleted_at IS NULL`).length, 2)

        yield* deliver(message(olena, "/reset", inThread(9)))
        yield* answered(world, "The conversation starts over.")
        const left = yield* sql`SELECT conversation_key FROM chat_threads WHERE deleted_at IS NULL`
        assert.deepStrictEqual(
          left.map((row) => row["conversation_key"]),
          ["telegram:111:5"]
        )
      }).pipe(Effect.provide(Layer.merge(realBot(world, url, mediaRoot, model), database(url))))
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("sets a Recipe's photo when asked, sends the Recipe with it, and undoes it", () =>
    Effect.gen(function* () {
      const url = yield* freshDatabase
      const mediaRoot = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.makeTempDirectoryScoped({ prefix: "refood-bot-media-" })
      )
      const memberId = yield* signUp(url)
      const world = makeWorld()
      const model = scriptedModel()
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* linked(world, memberId)
        const [member] = yield* sql<{ householdId: string }>`SELECT household_id AS "householdId" FROM members`
        const recipes = yield* RecipeRepository.pipe(
          Effect.provide(RecipeRepositoryLive),
          Effect.provideService(HouseholdScope, { memberId, householdId: HouseholdId.make(member?.householdId ?? "") })
        )
        const recipe = yield* recipes
          .create(
            Schema.decodeUnknownSync(RecipeContent)({
              title: "Borshch",
              locale: "en",
              servings: 4,
              ingredients: [],
              steps: []
            })
          )
          .pipe(Effect.provideService(ChangeContext, { checkpoint: Option.none(), origin: "member" }))

        model.scripts.push(
          callsTool("find_recipe_photos", { id: recipe.id }),
          callsTool("set_recipe_photo", {
            id: recipe.id,
            basedOn: recipe.revisionId,
            photo: { _tag: "Commons", file: "Borshch.jpg" }
          }),
          says("Here is your borshch.")
        )
        yield* deliver(message(olena, "Find a photo for the borshch.", inThread(5)))
        yield* until(() => world.posted.some((post) => post.kind === "photo"), "the photo")
        const photo = world.posted.find((post) => post.kind === "photo")
        assert.include(photo?.text ?? "", "Test Author · CC-BY")
        // The finder's offers reached the model, and their being outside text did not stop the write.
        assert.include(model.prompts.at(1) ?? "", "Borshch.jpg")
        assert.isTrue(Option.isSome((yield* recipes.get(recipe.id)).image))

        yield* until(() => world.posted.some((post) => post.buttons.some((each) => each.text === "Undo")), "Undo")
        yield* deliver(tap(olena, buttonData(world, "Undo"), undefined, inThread(5)))
        yield* until(() => world.posted.some((post) => post.text === "Undone."), "the undo")
        assert.deepStrictEqual((yield* recipes.get(recipe.id)).image, Option.none())
      }).pipe(
        Effect.provide(
          Layer.merge(
            realBot(world, url, mediaRoot, model, { fetcher: OnePixel, photoHttp: OnePhotoSource }),
            database(url)
          )
        )
      )
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  )

  it.live("records three foods from one sentence as one change, which one Undo takes back", () =>
    Effect.gen(function* () {
      const url = yield* freshDatabase
      const mediaRoot = yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
        fs.makeTempDirectoryScoped({ prefix: "refood-bot-media-" })
      )
      const memberId = yield* signUp(url)
      const world = makeWorld()
      const model = scriptedModel()
      yield* Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* linked(world, memberId)
        const live = sql`SELECT name FROM pantry_items WHERE deleted_at IS NULL ORDER BY name`

        model.scripts.push(
          callsTool("update_pantry", {
            changes: [
              { _tag: "Add", name: "eggs", amount: { quantity: 10, unit: "piece" }, level: null, place: null },
              { _tag: "Add", name: "chicken", amount: { quantity: 1, unit: "kg" }, level: null, place: null },
              { _tag: "Add", name: "salt", amount: null, level: null, place: null }
            ]
          }),
          says("All put away.")
        )
        yield* deliver(message(olena, "Bought 10 eggs, 1 kg of chicken and salt.", inThread(5)))
        yield* answered(
          world,
          "All put away.\n\nPantry updated\n• Added: Eggs — 10 pcs\n• Added: Chicken — 1 kg\n• Added: Salt — on hand"
        )
        assert.strictEqual((yield* live).length, 3)

        yield* deliver(tap(olena, buttonData(world, "Undo"), undefined, inThread(5)))
        yield* until(() => world.posted.some((post) => post.text === "Undone."), "the undo")
        assert.strictEqual((yield* live).length, 0)
      }).pipe(Effect.provide(Layer.merge(realBot(world, url, mediaRoot, model), database(url))))
    }).pipe(Effect.provide(NodeServices.layer))
  )
})
