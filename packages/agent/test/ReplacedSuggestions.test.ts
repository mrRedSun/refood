// A suggestion the chef corrects steps back: the new card names the ones it replaces, refood keeps
// only those of the same chat, and the chef's memory of the chat no longer offers them (#175).
import { assert, it } from "@effect/vitest"
import {
  type AgentEvent,
  ChatCard,
  ChatCardId,
  ChatMessage,
  RecipeId,
  replacedSuggestions,
  ToolCard
} from "@refood/domain"
import { DateTime, Effect, Option } from "effect"
import { readSuggestion } from "../src/index.ts"
import { callsTools, describeEngines, fakeThreads, says, scriptedModel, world } from "./fakes.ts"
import { omelette, suggest } from "./support/recipes.ts"

const at = DateTime.makeUnsafe("2026-12-01T00:00:00Z")
const soup = ChatCardId.make("5b0c1a7e-0000-4000-8000-000000000001")
const salad = ChatCardId.make("5b0c1a7e-0000-4000-8000-000000000002")
const stew = ChatCardId.make("5b0c1a7e-0000-4000-8000-000000000003")

const content = (title: string) => {
  const read = readSuggestion(omelette(title))
  if (read._tag === "Failure") {
    throw new Error("The omelette is a valid suggestion")
  }
  return read.success
}

const suggestion = (id: ChatCardId, title: string, savedAs: Option.Option<RecipeId> = Option.none()) =>
  ChatCard.make({
    id,
    card: ToolCard.cases.Suggestion.make({ content: content(title), photo: Option.none(), savedAs })
  })

/** A chat where the chef suggested a soup and a salad. */
const earlier = (saved: Option.Option<RecipeId> = Option.none()) => [
  ChatMessage.make({ author: "member", text: "Two lunches?", at, holdsImported: false, cards: [] }),
  ChatMessage.make({
    author: "agent",
    text: "Two ideas.",
    at,
    holdsImported: false,
    cards: [suggestion(soup, "Soup", saved), suggestion(salad, "Salad")]
  })
]

const shown = (events: readonly AgentEvent[]) =>
  events.flatMap((event) =>
    event._tag === "Card" && event.card._tag === "Suggestion"
      ? [{ id: event.id, title: event.card.content.title, replaces: event.card.replaces ?? [] }]
      : []
  )

const replacing = (title: string, replaces: readonly string[]) => suggest({ ...omelette(title), replaces })

describeEngines("a suggestion that replaces earlier ones", () => {
  it.effect("names the one card it replaces, and tells the chef it steps back", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(replacing("Lentil soup", [soup])), says("Here is another soup."))
      const { run } = world({ model, threads: fakeThreads(earlier()) })

      const events = yield* run("Swap the soup for something with lentils")

      assert.deepStrictEqual(
        shown(events).map(({ title, replaces }) => [title, replaces]),
        [["Lentil soup", [soup]]]
      )
      assert.include(model.asked[1]?.prompt, "It replaces 1 earlier card, which step back.")
    })
  )

  it.effect("lets one dish replace several, and several dishes replace one", () =>
    Effect.gen(function* () {
      const model = scriptedModel(
        callsTools(replacing("Stew", [soup, salad, soup]), replacing("Pie", [soup]), replacing("Tart", [soup])),
        says("Three new ones.")
      )
      const { run } = world({ model, threads: fakeThreads(earlier()) })

      const events = yield* run("Change both for something warmer")

      assert.deepStrictEqual(
        shown(events).map(({ replaces }) => replaces),
        [[soup, salad], [soup], [soup]]
      )
    })
  )

  it.effect("ignores a card it does not know, or of another chat, and refuses nothing", () =>
    Effect.gen(function* () {
      const model = scriptedModel(callsTools(replacing("Stew", ["card-of-another-chat", soup])), says("Here."))
      const { run } = world({ model, threads: fakeThreads(earlier()) })

      const events = yield* run("Change the soup")

      assert.deepStrictEqual(
        shown(events).map(({ replaces }) => replaces),
        [[soup]]
      )
      const alone = scriptedModel(callsTools(replacing("Stew", ["card-of-another-chat"])), says("Here."))
      const none = yield* world({ model: alone, threads: fakeThreads(earlier()) }).run("Change the soup")
      assert.strictEqual(shown(none).length, 1)
      assert.isFalse(
        none.some((event) => event._tag === "Card" && event.card._tag === "Suggestion" && "replaces" in event.card)
      )
    })
  )

  it.effect("replaces a card the chef showed in the reply before", () =>
    Effect.gen(function* () {
      const first = scriptedModel(callsTools(suggest(omelette("Soup"))), says("One."))
      const { run, threads } = world({ model: first })
      const events = yield* run("A soup?")
      const made = shown(events).at(0)
      if (made === undefined) {
        return assert.fail("The soup was not shown")
      }
      const again = scriptedModel(callsTools(replacing("Lentil soup", [made.id])), says("Changed."))
      const next = yield* world({ model: again, threads: fakeThreads(threads.messages) }).run("Make it lentil")
      assert.deepStrictEqual(
        shown(next).map(({ replaces }) => replaces),
        [[made.id]]
      )
    })
  )

  it.effect("stops offering a replaced card in the chef's memory of the chat, and keeps a saved one named", () =>
    Effect.gen(function* () {
      const savedSoup = RecipeId.make("5b0c1a7e-0000-4000-8000-0000000000aa")
      const history = [
        ...earlier(Option.some(savedSoup)),
        ChatMessage.make({ author: "member", text: "Swap both", at, holdsImported: false, cards: [] }),
        ChatMessage.make({
          author: "agent",
          text: "A new one.",
          at,
          holdsImported: false,
          cards: [
            ChatCard.make({
              id: stew,
              card: ToolCard.cases.Suggestion.make({
                content: content("Stew"),
                photo: Option.none(),
                savedAs: Option.none(),
                replaces: [soup, salad]
              })
            })
          ]
        })
      ]
      assert.deepStrictEqual([...replacedSuggestions(history.flatMap((message) => message.cards))], [soup, salad])
      const model = scriptedModel(says("Noted."))
      yield* world({ model, threads: fakeThreads(history) }).run("Plan the lunch")

      // The prompt is as sent, where the digests' quotes are escaped, once or twice by engine.
      const prompt = (model.asked[0]?.prompt ?? "").replaceAll("\\", "")
      assert.include(prompt, `"cardId":"${soup}","savedAsRecipeId":"${savedSoup}","title":"Soup","replaced"`)
      assert.include(prompt, `"cardId":"${salad}","title":"Salad","replaced"`)
      assert.notInclude(prompt, `"cardId":"${salad}","title":"Salad","servings"`)
      assert.include(prompt, `"cardId":"${stew}","title":"Stew","servings"`)
    })
  )
})
