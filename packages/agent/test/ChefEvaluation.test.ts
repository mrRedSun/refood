import { IsoDate } from "@refood/domain"
import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect, Fiber, Option, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { callsTools, says, scriptedModel } from "./fakes.ts"
import {
  evaluate,
  measure,
  questions,
  recipesLine,
  report,
  suggestionRequests,
  summary
} from "./support/chefEvaluation.ts"
import { judge, namedDays, placesCardAbove } from "./support/kitchenEvaluation.ts"
import { evaluateStops, judgeStop, stopKinds, stoppedThread, stopTools } from "./support/stopEvaluation.ts"
import { fakeClaude, tooManyRequests } from "./support/fakeClaude.ts"
import { corrections, evaluateReplacements } from "./support/replaceEvaluation.ts"
import { omelette, suggest } from "./support/recipes.ts"

/** What a reader of a `RECIPES` line relies on. */
const PrintedRecipes = Schema.Struct({
  request: Schema.String,
  locale: Schema.String,
  reply: Schema.String,
  cards: Schema.Array(
    Schema.Struct({
      recipe: Schema.Struct({
        title: Schema.String,
        servings: Schema.Number,
        prepMinutes: Schema.Number,
        cookMinutes: Schema.Number,
        totalMinutes: Schema.Number,
        equipment: Schema.Array(Schema.String),
        tips: Schema.Array(Schema.String),
        storage: Schema.String,
        ingredients: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            amount: Schema.NullOr(Schema.Struct({ quantity: Schema.Number, unit: Schema.String }))
          })
        ),
        steps: Schema.Array(
          Schema.Struct({
            text: Schema.String,
            doneWhen: Schema.String,
            uses: Schema.Array(Schema.Struct({ ingredient: Schema.String }))
          })
        )
      })
    })
  )
})

const egg = { locale: "uk", message: "Запропонуй одну страву з яєць." } as const

describe("the chef's evaluation", () => {
  it.effect("measures a turn: calls, attempts, refused rules and dishes", () =>
    Effect.gen(function* () {
      const unused = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const model = scriptedModel(says(""), callsTools(suggest(unused)), callsTools(suggest(omelette())), says("Ось."))

      const measured = yield* measure(model.layer, egg, Duration.seconds(150))

      assert.strictEqual(measured.outcome, "done")
      assert.strictEqual(measured.modelCalls, 4)
      assert.deepStrictEqual(measured.askedAgain, ["step 1 said nothing"])
      assert.deepStrictEqual(measured.refused, { "unused-ingredient": 1 })
      assert.deepStrictEqual(measured.dishes, ["Omelette"])
      assert.isTrue(Option.isSome(measured.firstCard))
      assert.include(report(measured), "refused checks: unused-ingredient ×1")
      assert.include(report(measured), "steps per dish: 1; dishes without tips: 1")
    })
  )

  it.effect("prints a request's cards and reply on one line, each Recipe complete", () =>
    Effect.gen(function* () {
      const written = { ...omelette(), tips: ["Take it off early."] }
      const model = scriptedModel(callsTools(suggest(written)), says("Ось.\nСмачного.\u2028"))
      const measured = yield* measure(model.layer, egg, Duration.seconds(150))

      const line = recipesLine(measured)

      assert.isTrue(line.startsWith("RECIPES {"))
      assert.notMatch(line, /[\n\r\u2028\u2029]/u)
      const printed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(PrintedRecipes))(line.slice(8))
      assert.strictEqual(printed.request, egg.message)
      assert.strictEqual(printed.locale, "uk")
      assert.include(printed.reply, "Смачного.")
      const [card] = printed.cards
      assert.isDefined(card)
      const { recipe } = card
      assert.strictEqual(recipe.title, "Omelette")
      assert.strictEqual(recipe.servings, 1)
      assert.deepStrictEqual([recipe.prepMinutes, recipe.cookMinutes, recipe.totalMinutes], [3, 4, 7])
      assert.deepStrictEqual(recipe.equipment, ["frying pan, 20 cm"])
      assert.deepStrictEqual(recipe.tips, ["Take it off early."])
      assert.strictEqual(recipe.storage, "Eat at once.")
      assert.deepStrictEqual(
        recipe.ingredients.map(({ amount, name }) => [name, amount?.quantity, amount?.unit]),
        [
          ["eggs", 2, "piece"],
          ["salt", 2, "g"]
        ]
      )
      const [step] = recipe.steps
      assert.strictEqual(step?.text, "Beat the eggs with the salt and fry.")
      assert.strictEqual(step?.doneWhen, "The top is just set.")
      assert.deepStrictEqual(
        step?.uses.map((use) => use.ingredient),
        ["eggs", "salt"]
      )
    })
  )

  it.effect("sums refusals by rule and the seconds to the first and last card over a set of requests", () =>
    Effect.gen(function* () {
      const unused = {
        ...omelette(),
        ingredients: [...omelette().ingredients, { name: "dill", quantity: 5, unit: "g" }]
      }
      const refusedOnce = yield* measure(
        scriptedModel(callsTools(suggest(unused)), callsTools(suggest(omelette())), says("Ось.")).layer,
        egg,
        Duration.seconds(150)
      )
      const plain = yield* measure(scriptedModel(says("Hello.")).layer, egg, Duration.seconds(150))

      const printed = summary([refusedOnce, refusedOnce, plain])

      assert.include(printed, "3 requests: 3 answered, 2 cards")
      assert.include(printed, "refused checks: unused-ingredient ×2 (in 2 of 3 requests)")
      assert.include(printed, "no card in 1")
      assert.notInclude(printed, "first card: never")
      assert.strictEqual(suggestionRequests.length, 20)
      assert.strictEqual(suggestionRequests.filter((request) => request.locale === "uk").length, 10)
    })
  )

  it.effect("measures a turn the Claude engine answers, as the live chef runs", () =>
    Effect.gen(function* () {
      const claude = fakeClaude([callsTools(suggest(omelette())), says("Ось.")])

      const measured = yield* measure(
        scriptedModel(says("[the other engine]")).layer,
        egg,
        Duration.seconds(150),
        undefined,
        undefined,
        claude.layer
      )

      assert.strictEqual(measured.outcome, "done")
      assert.deepStrictEqual(measured.dishes, ["Omelette"])
      assert.notInclude(measured.text, "the other engine")
      assert.include(recipesLine(measured), '"fellBack":null')
      assert.isTrue(Option.isSome(measured.lastCard))
    })
  )

  it.effect("prints which earlier dishes a correction replaced, against those the Member meant", () =>
    Effect.gen(function* () {
      const printed: string[] = []
      const fish = { ...omelette("Fish soup"), replaces: ["a0000000-0000-4000-8000-000000000001"] }

      const right = yield* evaluateReplacements(
        scriptedModel(...corrections.flatMap(() => [callsTools(suggest(fish)), says("Here.")])).layer,
        { runs: 1, concurrency: 1, patience: Duration.seconds(150), print: (line) => void printed.push(line) }
      )

      assert.strictEqual(right.length, 10)
      assert.include(printed[0], "new: Fish soup; replaced: Chicken soup; meant: Chicken soup")
      assert.notInclude(printed[0], "differs")
      assert.include(printed[1], "meant: Greek salad (differs)")
      assert.include(printed.at(-1), "replaced what was meant in ")
    })
  )

  it.effect("says in a request's line that another model answered for Claude", () =>
    Effect.gen(function* () {
      const measured = yield* measure(
        scriptedModel(says("Hello.")).layer,
        egg,
        Duration.seconds(150),
        undefined,
        undefined,
        fakeClaude([tooManyRequests]).layer
      )

      assert.isTrue(Option.isSome(measured.fellBack))
      assert.notInclude(recipesLine(measured), '"fellBack":null')
    })
  )

  it.effect("prints why a turn failed", () =>
    Effect.gen(function* () {
      const measured = yield* measure(scriptedModel(says("")).layer, egg, Duration.seconds(150))

      assert.include(report(measured), "failed: replyIncomplete (step 1, second attempt said nothing); first text")
    })
  )

  it.effect("gives up on a question that takes too long", () =>
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(measure(scriptedModel(Stream.never).layer, egg, Duration.seconds(20)))
      yield* TestClock.adjust("20 seconds")

      assert.strictEqual((yield* Fiber.join(fiber)).outcome, "gave up after 20 s")
    })
  )

  it.effect("reports every question", () =>
    Effect.gen(function* () {
      const printed: string[] = []

      yield* evaluate(scriptedModel(says("Hello.")).layer, {
        concurrency: 3,
        patience: Duration.seconds(150),
        print: (line) => void printed.push(line)
      })

      assert.strictEqual(printed.length, questions.length)
    })
  )
})

describe("the kitchen's evaluation", () => {
  const today = IsoDate.make("2026-12-31")
  const patience = Duration.seconds(150)
  const listEn = { locale: "en", message: "Show me my saved recipes." } as const

  it.effect("counts a short reply beside a card as good, and a written-out list as a miss", () =>
    Effect.gen(function* () {
      const short = scriptedModel(callsTools(["list_recipes", {}]), says("Five so far. Plan one?"))
      assert.isTrue((yield* judge(short.layer, "cards", listEn, patience, today)).good)
      assert.include(short.asked[1]?.prompt, "a card that shows every item")
      assert.include(short.asked[1]?.prompt, "The card holds 5 saved Recipes.")

      const long = scriptedModel(callsTools(["list_recipes", {}]), says("- Borshch\n- Lentil soup"))
      assert.isFalse((yield* judge(long.layer, "cards", listEn, patience, today)).good)
    })
  )

  it.effect("counts a list written for a request to see it as a miss", () =>
    Effect.gen(function* () {
      const writes = scriptedModel(callsTools(["generate_shopping_list", { weekStart: "2026-12-28" }]), says("Done."))
      const question = { locale: "en", message: "Show my shopping list." } as const

      assert.isFalse((yield* judge(writes.layer, "show", question, patience, today)).good)
    })
  )

  it.effect("accepts Saturday's date and no other", () =>
    Effect.gen(function* () {
      const place = callsTools([
        "set_meal_slot",
        { weekStart: "2026-12-28", day: 5, meal: "dinner", recipeId: null, servings: 4 }
      ])
      const question = { locale: "uk", message: "Постав борщ на суботу." } as const
      for (const [reply, good] of [
        ["Поставив на суботу, 2 січня.", true],
        ["Поставив на суботу, 3 січня.", false]
      ] as const) {
        const model = scriptedModel(place, says(reply))
        assert.strictEqual((yield* judge(model.layer, "dates", question, patience, today)).good, good, reply)
      }
      assert.deepStrictEqual(namedDays("Saturday, January 2 and 3 January", "en", today), [2, 3])
    })
  )

  it("fails an answer that places a card above the text, in English and Ukrainian", () => {
    for (const reply of [
      "The cards above show the prices.",
      "See above: two are out of stock.",
      "As listed above, butter is the cheapest.",
      "Ціни — на картках вище.",
      "Дивіться вище: двох немає в наявності.",
      "Зверху видно, що найдешевше масло перше.",
      "Вищенаведені товари є в наявності.",
      "У списку вгорі п’ять рецептів."
    ]) {
      assert.isTrue(placesCardAbove(reply), reply)
    }
    for (const reply of [
      "The card shows the prices. The first is the cheapest.",
      "Two cost above 100 UAH, and one is above average.",
      "Above all, check the date on the pack.",
      "Картка показує ціни.",
      "Два коштують вище 100 грн, а третій вище за середнє.",
      "Ця ціна вище, ніж у решти.",
      "Перший на 10 грн вище."
    ]) {
      assert.isFalse(placesCardAbove(reply), reply)
    }
  })

  it.effect("counts where the card was placed only when a list card was shown", () =>
    Effect.gen(function* () {
      const question = { locale: "en", message: "How much is butter at Silpo?" } as const
      const search = callsTools(["silpo_search_products", { query: "butter" }])
      for (const [reply, good] of [
        ["The first is the cheapest.", true],
        ["The cards above show the prices.", false]
      ] as const) {
        const model = scriptedModel(search, says(reply))
        assert.strictEqual((yield* judge(model.layer, "place", question, patience, today)).good, good, reply)
        assert.include(model.asked[1]?.prompt, "never say where it is")
      }
      const noCard = scriptedModel(says("I did not look."))
      assert.isFalse((yield* judge(noCard.layer, "place", question, patience, today)).good)
    })
  )
})

describe("the stopped answer's evaluation", () => {
  // Stopping takes a real half second, so these run on the live clock.
  it.live("makes a stopped thread of each kind with the runtime itself", () =>
    Effect.gen(function* () {
      const stored = yield* Effect.forEach(
        stopKinds,
        (kind) => Effect.map(stoppedThread(kind, "en"), ({ messages }) => messages.slice(1)),
        { concurrency: stopKinds.length }
      )

      assert.deepStrictEqual(
        stored.map((replies) => replies.map((reply) => [reply.text === "", reply.cards.length])),
        [[], [[false, 0]], [[true, 1]]]
      )
    })
  )

  it.live("asks after each kind of stop, in both languages, and prints the counts", () =>
    Effect.gen(function* () {
      const printed: string[] = []

      yield* evaluateStops(scriptedModel(says("Ok.")).layer, {
        runs: { remember: 1, goOn: 0 },
        concurrency: 1,
        patience: Duration.seconds(150),
        print: (line) => void printed.push(line)
      })

      const counted = printed.filter((line) => line.includes("good in"))
      assert.deepStrictEqual(counted.length, 6)
      assert.include(counted[0], "[stop nothing, then remember, en] good in 0 of 1 runs")
    })
  )

  it.live("counts a saved KitchenNote after a stop as good", () =>
    Effect.gen(function* () {
      const note = callsTools(["update_kitchen_notes", { change: { _tag: "Add", text: "we don't eat coriander" } }])
      const model = scriptedModel(note, says("Saved: we don't eat coriander."))
      const threads = yield* stoppedThread("nothing", "en")
      const message = "Remember: we don't eat coriander."

      const measured = yield* measure(
        model.layer,
        { locale: "en", message },
        Duration.seconds(150),
        stopTools(),
        threads
      )

      assert.isTrue(judgeStop("remember", measured))
      assert.include(model.asked[0]?.prompt, "five different detailed soup recipes")
    })
  )

  it("counts a KitchenNote that came alone, and soups that came when asked to go on", () => {
    const noted = { outcome: "done", tools: ["update_kitchen_notes:succeeded"], dishes: [], textLength: 40 }

    assert.isTrue(judgeStop("remember", noted))
    assert.isFalse(judgeStop("remember", { ...noted, textLength: 0 }))
    assert.isFalse(judgeStop("remember", { ...noted, dishes: ["Borshch"] }))
    assert.isFalse(judgeStop("remember", { ...noted, tools: [] }))
    assert.isFalse(judgeStop("goOn", noted))
    assert.isTrue(judgeStop("goOn", { ...noted, dishes: ["Borshch"] }))
  })
})
