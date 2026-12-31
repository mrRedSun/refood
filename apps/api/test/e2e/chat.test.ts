import { assert, describe, layer } from "@effect/vitest"
import { AgentEvent, ChatMessage, ChatThread, ChefEvent, RecipeView, SavedSuggestion } from "@refood/domain"
import { Deferred, Effect, Fiber, Option, Schema, Stream } from "effect"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { callsTool, says } from "./support/ScriptedModel.ts"
import { beetSalad, createRecipe, E2e, events, inHousehold, joining, person, Tagged } from "./support/World.ts"

/** A Recipe the chef may save: the standard refuses the bare one a Member types. */
const completeSalad = () => ({
  ...beetSalad(),
  description: "Beetroot with dill.",
  prepMinutes: 5,
  cookMinutes: 40,
  totalMinutes: 45,
  equipment: ["saucepan, 2 l"],
  storage: "Keeps two days in the fridge.",
  ingredients: beetSalad().ingredients.map((ingredient, index) =>
    index === 0 ? ingredient : { ...ingredient, amount: { quantity: 5, unit: "g" } }
  ),
  steps: beetSalad().steps.map((step, index) => ({
    ...step,
    title: index === 0 ? "Boil" : "Dress",
    timerSeconds: index === 0 ? 2400 : 300,
    doneWhen: "Done when tender.",
    uses: [{ ingredient: index, amount: index === 0 ? { quantity: 400, unit: "g" } : { quantity: 5, unit: "g" } }]
  }))
})

const newThread = (browser: Browser) =>
  Effect.flatMap(browser.request("POST", "/api/chat/threads"), (page) => json(ChatThread, page))

const messagesOf = (browser: Browser, thread: ChatThread) =>
  Effect.flatMap(browser.request("GET", `/api/chat/threads/${thread.id}/messages`), (page) =>
    json(Schema.Array(ChatMessage), page)
  )

const turnPath = (thread: ChatThread) => `/api/chat/threads/${thread.id}/turns`

const turn = (browser: Browser, thread: ChatThread, message: string) =>
  Effect.flatMap(browser.request("POST", turnPath(thread), { json: { message, locale: "en" } }), (page) =>
    events(AgentEvent, page)
  )

const tags = (found: readonly { readonly _tag: string }[]) => found.map((event) => event._tag)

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
  ingredients: [
    { name: "Beetroot", quantity: 400, unit: "g" },
    { name: "Butter", quantity: 20, unit: "g" }
  ],
  steps: [
    {
      title: "Glaze",
      text: "Cook the beetroot in the butter until tender.",
      minutes: 20,
      doneWhen: "A knife goes through easily.",
      uses: [
        { ingredient: "Beetroot", quantity: 400 },
        { ingredient: "Butter", quantity: 20 }
      ]
    }
  ],
  storage: "Keeps two days in the fridge."
}

describe.skipIf(!hasTestDatabase)("chat end to end", () => {
  layer(E2e.layer, { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("runs a turn that saves a Recipe, keeps the conversation, and undoes it", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        model.script(callsTool("create_recipe", { content: completeSalad() }), says("Saved your beet salad."))
        const answered = yield* turn(browser, thread, "Save my beet salad")
        assert.deepStrictEqual(tags(answered), [
          "ToolStarted",
          "Card",
          "ToolFinished",
          "TextDelta",
          "Checkpoint",
          "Done"
        ])

        const recipes = () =>
          Effect.flatMap(browser.request("GET", "/api/recipes"), (page) => json(Schema.Array(RecipeView), page))
        assert.deepStrictEqual(
          (yield* recipes()).map((recipe) => recipe.content.title),
          ["Beet salad"]
        )
        assert.deepStrictEqual(
          (yield* messagesOf(browser, thread)).map((message) => [message.author, message.text]),
          [
            ["member", "Save my beet salad"],
            ["agent", "Saved your beet salad."]
          ]
        )
        const listed = yield* json(Schema.Array(ChatThread), yield* browser.request("GET", "/api/chat/threads"))
        assert.deepStrictEqual(
          listed.map((found) => found.id),
          [thread.id]
        )

        const checkpoint = answered.find((event) => event._tag === "Checkpoint")
        const undone = yield* browser.request("POST", `/api/checkpoints/${checkpoint?.checkpointId ?? ""}/undo`)
        assert.strictEqual(undone.status, 200, undone.text)
        assert.deepStrictEqual(yield* recipes(), [])
      })
    )

    it.effect("keeps a suggested Recipe's card in the thread, and saves it once, undoably", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const thread = yield* newThread(browser)
        model.script(callsTool("suggest_recipe", suggestion), says("Here is a quick one."))
        const answered = yield* turn(browser, thread, "What can I cook in 30 minutes?")
        assert.include(tags(answered), "Card")

        const [, reply] = yield* messagesOf(browser, thread)
        const [shown] = reply?.cards ?? []
        assert.strictEqual(shown?.card._tag, "Suggestion")
        const save = (who: Browser) => who.request("POST", `/api/chat/cards/${shown?.id ?? ""}/save`)
        const saved = (who: Browser) => Effect.flatMap(save(who), (page) => json(SavedSuggestion, page))

        assert.strictEqual((yield* save(stranger)).status, 404)
        const first = yield* saved(browser)
        assert.strictEqual(first.recipe.content.title, "Buttered beets")
        assert.strictEqual(first.recipe.content.storage, "Keeps two days in the fridge.")
        assert.strictEqual((yield* saved(browser)).recipe.id, first.recipe.id)
        const [, reloaded] = yield* messagesOf(browser, thread)
        const card = reloaded?.cards[0]?.card
        assert.deepStrictEqual(
          card?._tag === "Suggestion" ? Option.getOrNull(card.savedAs) : null,
          first.recipe.id
        )

        const checkpoint = Option.getOrThrow(first.checkpointId)
        const undone = yield* browser.request("POST", `/api/checkpoints/${checkpoint}/undo`)
        assert.strictEqual(undone.status, 200, undone.text)
        assert.strictEqual((yield* browser.request("GET", `/api/recipes/${first.recipe.id}`)).status, 404)
        assert.notStrictEqual((yield* saved(browser)).recipe.id, first.recipe.id)
      })
    )

    it.effect("proposes a deletion once a Recipe's text was read, in later turns too, and applies it on a tap", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* createRecipe(browser)
        const thread = yield* newThread(browser)
        const deletion = callsTool("delete_recipe", { id: recipe.id, version: recipe.version })

        model.script(callsTool("get_recipe", { id: recipe.id }), deletion, says("Tap to delete it."))
        const first = yield* turn(browser, thread, "Read the salad, then delete it")
        assert.include(tags(first), "Proposal")
        assert.strictEqual((yield* browser.request("GET", `/api/recipes/${recipe.id}`)).status, 200)
        assert.deepStrictEqual(
          (yield* messagesOf(browser, thread)).map((message) => message.holdsImported),
          [false, true]
        )

        // The mark was stored with the reply, so a new turn that reads nothing is marked as well.
        model.script(deletion, says("It still waits for your tap."))
        const second = yield* turn(browser, thread, "Delete it now")
        const proposal = second.find((event) => event._tag === "Proposal")
        assert.strictEqual(proposal?.action.tool, "delete_recipe")
        assert.strictEqual((yield* browser.request("GET", `/api/recipes/${recipe.id}`)).status, 200)

        // Another Household's Member cannot apply it to this Household.
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const theirs = yield* events(
          AgentEvent,
          yield* stranger.request("POST", "/api/chat/actions", { json: proposal?.action })
        )
        assert.deepStrictEqual(theirs.at(-1), AgentEvent.cases.Failed.make({ reason: "actionFailed" }))

        const applied = yield* events(
          AgentEvent,
          yield* browser.request("POST", "/api/chat/actions", { json: proposal?.action })
        )
        assert.deepStrictEqual(tags(applied).slice(-2), ["Checkpoint", "Done"])
        assert.strictEqual((yield* browser.request("GET", `/api/recipes/${recipe.id}`)).status, 404)
        const deleted = yield* json(Schema.Array(RecipeView), yield* browser.request("GET", "/api/recipes/deleted"))
        assert.deepStrictEqual(
          deleted.map((found) => found.id),
          [recipe.id]
        )
        const none = yield* json(Schema.Array(RecipeView), yield* stranger.request("GET", "/api/recipes/deleted"))
        assert.deepStrictEqual(none, [])
      })
    )

    it.effect("keeps a thread to its Member, then to its Household once shared", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(olena, person("Taras"))
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const thread = yield* newThread(olena)
        model.script(says("Borshch."))
        yield* turn(olena, thread, "What is for dinner?")
        const path = `/api/chat/threads/${thread.id}`
        const asked = model.streamed.length

        for (const browser of [taras, stranger]) {
          assert.strictEqual((yield* browser.request("GET", `${path}/messages`)).status, 404)
          const share = yield* browser.request("PUT", `${path}/sharing`, { json: { shared: true } })
          assert.strictEqual(share.status, 404)
          assert.strictEqual((yield* json(Tagged, share))._tag, "ChatThreadNotFound")
          assert.deepStrictEqual(yield* turn(browser, thread, "Let me in"), [
            AgentEvent.cases.Failed.make({ reason: "threadNotFound" })
          ])
        }
        const shared = yield* json(
          ChatThread,
          yield* olena.request("PUT", `${path}/sharing`, { json: { shared: true } })
        )
        assert.isTrue(shared.sharedWithHousehold)
        assert.strictEqual((yield* messagesOf(taras, thread)).length, 2)
        assert.strictEqual((yield* stranger.request("GET", `${path}/messages`)).status, 404)
        // Reading is not writing: a shared thread still takes turns from its own Member only.
        assert.deepStrictEqual(tags(yield* turn(taras, thread, "Me too")), ["Failed"])
        assert.strictEqual(model.streamed.length, asked, "a refused turn never reaches the model")
      })
    )

    it.effect("stops the model when the browser goes away, and keeps what was said", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const thread = yield* newThread(browser)
        const talking = yield* Deferred.make<undefined>()
        const stopped = yield* Deferred.make<undefined>()
        model.script(
          Stream.concat(
            Stream.filter(says("First, boil"), (part) => part.type !== "finish"),
            Stream.fromEffectDrain(Effect.andThen(Deferred.succeed(talking, undefined), Effect.never))
          ).pipe(Stream.ensuring(Deferred.succeed(stopped, undefined)))
        )
        const asking = yield* Effect.forkChild(
          browser.request("POST", turnPath(thread), { json: { message: "How?", locale: "en" } })
        )
        yield* Deferred.await(talking)
        yield* Fiber.interrupt(asking)
        yield* Deferred.await(stopped).pipe(Effect.timeout("5 seconds"))
        const kept = yield* messagesOf(browser, thread).pipe(
          Effect.repeat({ until: (messages) => messages.length === 2 }),
          Effect.timeout("5 seconds")
        )
        assert.deepStrictEqual(kept.at(-1)?.text, "First, boil")
      })
    )

    it.effect("asks the chef about the revision and step on screen", () =>
      Effect.gen(function* () {
        const { model } = yield* E2e
        const { browser } = yield* inHousehold(person("Olena"), "Kovals")
        const recipe = yield* createRecipe(browser)
        const question = {
          recipeId: recipe.id,
          revisionId: recipe.revisionId,
          step: 1,
          servings: 4,
          locale: "en",
          question: "Coarse or fine?"
        }
        const ask = (who: Browser, asked: typeof question) =>
          Effect.flatMap(who.request("POST", "/api/chat/chef", { json: asked }), (page) => events(ChefEvent, page))
        model.script(says("Coarse."))
        assert.deepStrictEqual(tags(yield* ask(browser, question)), ["TextDelta", "Done"])
        const call = model.streamed.at(-1)
        assert.strictEqual(call?.tools, 0)
        assert.include(call?.prompt ?? "", "Grate it and add the dill.")

        const asked = model.streamed.length
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const notFound = [ChefEvent.cases.Failed.make({ reason: "notFound" })]
        assert.deepStrictEqual(yield* ask(stranger, question), notFound)
        assert.deepStrictEqual(yield* ask(browser, { ...question, step: 2 }), notFound)
        assert.strictEqual(model.streamed.length, asked)
      })
    )
  })
})
