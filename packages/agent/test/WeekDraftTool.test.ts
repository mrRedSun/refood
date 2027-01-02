import { assert, describe, it } from "@effect/vitest"
import { ChatCardId, MemberId, RecipeContent, RecipeId, Servings, ToolCard } from "@refood/domain"
import { Option, Result, Schema } from "effect"
import { draftKnowledge, readWeekDraft, weekRefusal } from "../src/WeekDraftTool.ts"
import { holdsTable, weekRequests } from "./support/weekEvaluation.ts"

const roman = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d9b01")
const borshch = RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d9a01")
const older = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d9c01")
const newer = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d9c02")

const content = (title: string) =>
  Schema.decodeUnknownSync(RecipeContent)({
    title,
    locale: "uk",
    servings: 2,
    ingredients: [
      { name: "Сир", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: [{ text: "Засмажити.", timerSeconds: null }]
  })

const knows = draftKnowledge(
  [
    {
      id: older,
      card: ToolCard.cases.Suggestion.make({
        content: content("Сирники"),
        photo: Option.none(),
        savedAs: Option.none()
      })
    },
    {
      id: newer,
      card: ToolCard.cases.Suggestion.make({
        content: content("Сирники з родзинками"),
        photo: Option.none(),
        savedAs: Option.none(),
        replaces: [older]
      })
    }
  ],
  [
    ToolCard.cases.RecipeList.make({
      recipes: [{ recipeId: borshch, title: "Борщ", servings: Servings.make(4), photo: Option.none() }]
    })
  ],
  [roman]
)

const dish = (
  fields: Partial<Record<"recipeId" | "cardId" | "text", string>> & { readonly forMemberIds?: readonly string[] }
) => ({
  day: 1,
  meal: "dinner",
  recipeId: fields.recipeId ?? null,
  cardId: fields.cardId ?? null,
  text: fields.text ?? null,
  forMemberIds: fields.forMemberIds ?? null
})

describe("a week the chef puts up", () => {
  it("names each dish by the Recipe or suggestion the chat showed, never by the model's words", () => {
    const read = readWeekDraft(
      {
        weekStart: "2027-01-04",
        dishes: [
          dish({ recipeId: borshch }),
          dish({ cardId: newer, forMemberIds: [roman] }),
          dish({ text: " Leftovers " })
        ]
      },
      knows
    )
    assert.isTrue(Result.isSuccess(read))
    if (Result.isFailure(read)) return
    assert.deepStrictEqual(
      read.success.entries.map(({ dish: shown }) => (shown._tag === "Note" ? shown.text : shown.title)),
      ["Борщ", "Сирники з родзинками", "Leftovers"]
    )
    assert.strictEqual(read.success.entries[1]?.eatenBy._tag, "Members")
  })

  it.each([
    [{ weekStart: "2027-01-05", dishes: [dish({ recipeId: borshch })] }, "Monday"],
    [{ weekStart: "2027-01-04", dishes: [] }, "no dish"],
    [{ weekStart: "2027-01-04", dishes: [dish({ recipeId: borshch, text: "Borshch" })] }, "exactly one"],
    [
      { weekStart: "2027-01-04", dishes: [dish({ recipeId: RecipeId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d9a09") })] },
      "list_recipes"
    ],
    [{ weekStart: "2027-01-04", dishes: [dish({ cardId: older })] }, "still stands"],
    [{ weekStart: "2027-01-04", dishes: [dish({ text: "Pasta", forMemberIds: ["someone"] })] }, "not a Member"],
    [{ weekStart: "2027-01-04" }, "could not be read"]
  ])("refuses a week that is not right, saying why: %j", (input, because) => {
    const read = readWeekDraft(input, knows)
    assert.isTrue(Result.isFailure(read))
    if (Result.isSuccess(read)) return
    assert.include(weekRefusal(read.failure), because)
  })
})

describe("the week evaluation", () => {
  it("tells a table in the reply from plain sentences", () => {
    assert.isTrue(holdsTable("Here is the week.\n\n| Day | Dinner |\n|---|---|\n| Mon | Soup |"))
    assert.isFalse(holdsTable("The card shows the week; Tuesday is the quickest."))
    assert.strictEqual(weekRequests.length, 10)
  })
})
