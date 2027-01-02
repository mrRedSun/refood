import { assert, describe, it } from "@effect/vitest"
import { ImportJobId, IsoDate, KitchenNoteId, MealPrepId, SilpoProductId, ToolCard } from "@refood/domain"
import { makeTurnCards } from "../src/index.ts"

const id = "00000000-0000-4000-8000-000000000001"
const note = (text: string) => ToolCard.cases.KitchenNote.make({ noteId: KitchenNoteId.make(id), text })

describe("the cards of a turn", () => {
  it("replaces a card about the same thing under the same id, and adds others", () => {
    const cards = makeTurnCards()

    const first = cards.put(note("No dill"))
    const again = cards.put(note("No dill at all"))
    cards.put(ToolCard.cases.ImportJob.make({ jobId: ImportJobId.make(id) }))
    cards.put(ToolCard.cases.Products.make({ products: [] }))
    cards.put(ToolCard.cases.Products.make({ products: [] }))

    assert.strictEqual(again.id, first.id)
    assert.deepStrictEqual(
      cards.all().map((card) => card.card._tag),
      ["KitchenNote", "ImportJob", "Products", "Products"]
    )
  })

  it("shows a MealPrep once, as it was last changed", () => {
    const cards = makeTurnCards()
    const prep = (title: string) =>
      ToolCard.cases.MealPrep.make({
        mealPrepId: MealPrepId.make(id),
        title,
        cookOn: IsoDate.make("2027-01-03"),
        dishes: [],
        handsOnMinutes: 40,
        totalMinutes: 95,
        archived: false
      })
    cards.put(prep("Sunday"))
    cards.put(prep("Saturday"))
    assert.deepStrictEqual(
      cards.all().map(({ card }) => card),
      [prep("Saturday")]
    )
  })

  it("adds up the cart's names, so a later reading drops none a button needs", () => {
    const cards = makeTurnCards()
    const named = (id: string) =>
      ToolCard.cases.CartNames.make({ products: [{ productId: SilpoProductId.make(id), title: id }] })

    cards.put(named("tea"))
    cards.put(named("salt"))

    assert.deepStrictEqual(
      cards.all().map(({ card }) => (card._tag === "CartNames" ? card.products.map(({ title }) => title) : [])),
      [["tea", "salt"]]
    )
  })

  it("does not count a card nothing draws as something shown", () => {
    const cards = makeTurnCards()
    cards.put(ToolCard.cases.CartNames.make({ products: [] }))
    cards.put(ToolCard.cases.Proposal.make({ action: { tool: "delete_recipe", input: {} }, state: "waiting" }))
    assert.isFalse(cards.any())
    cards.put(ToolCard.cases.Products.make({ products: [] }))
    assert.isTrue(cards.any())
  })
})
