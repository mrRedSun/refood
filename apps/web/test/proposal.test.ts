import { ItemMatch, KitchenNoteId, SilpoProductId } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { describeChange, nothingKnown, parseProposal, type Known } from "../src/features/chat/proposal.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"
import { planIds, recipes, shoppingList, weekView } from "./planFixtures.ts"
import { parseWeek } from "../src/features/plan/week.ts"

const week = Option.getOrThrow(parseWeek("2027-01-04"))
const noteId = KitchenNoteId.make("9c1e3a5b-7d8f-4b2c-8d6e-8f0a2b4c6d7e")

const salmon = SilpoProductId.make("salmon")

const matches = Schema.decodeUnknownSync(Schema.Array(ItemMatch))([
  {
    itemId: planIds.milk,
    candidates: [{ productId: "plain", title: "Plain milk", price: 42.5, unit: "l", inStock: true }],
    suggestion: null
  }
])

const known: Known = {
  recipes,
  week: Option.some(weekView(week, { planned: true })),
  list: Option.some(shoppingList()),
  matches
}

const slot = { weekStart: week, day: 0, meal: "dinner" }
const list = { listId: planIds.list, version: 1 }

const describeIn = (
  tool: string,
  input: Schema.Json,
  options: { readonly known?: Known; readonly locale?: "en" | "uk" } = {}
) => {
  const locale = options.locale ?? "en"
  return Option.getOrUndefined(
    Option.flatMap(parseProposal({ tool, input }), (change) =>
      describeChange(
        change,
        options.known ?? known,
        {
          notes: new Map([[noteId, "No pork"]]),
          suggestions: new Map(),
          products: new Map([[salmon, "Salmon fillet"]])
        },
        {
          t: locale === "en" ? en : uk,
          locale
        }
      )
    )
  )
}

describe("a proposed change of the Pantry", () => {
  it("names what would go, and every food it changes", () => {
    const description = describeIn("update_pantry", {
      changes: [
        { _tag: "Remove", name: "milk", place: null },
        { _tag: "Use", name: "eggs", used: "all", place: null },
        { _tag: "Add", name: "bread", amount: null, level: null, place: null }
      ]
    })
    expect(description?.label).toBe("Clear from the Pantry: milk, eggs")
    expect(description?.lines).toEqual(["Removed: milk", "Used: eggs", "Added: bread"])
  })
})

describe("a proposed change", () => {
  it.each([
    ["delete_recipe", { id: planIds.recipe, version: 1 }, "Delete recipe “Borshch”"],
    ["remove_meal_slot", slot, "Remove “Borshch”: Dinner, Monday, January 4"],
    ["set_meal_slot", { ...slot, recipeId: null, servings: 2 }, "Remove “Borshch”: Dinner, Monday, January 4"],
    [
      "set_meal_slot",
      { ...slot, day: 1, recipeId: planIds.recipe, servings: 2 },
      "Plan “Borshch”: Dinner, Tuesday, January 5"
    ],
    ["update_shopping_list_items", { ...list, items: [] }, "Remove from the list: Milk"],
    ["silpo_sync_cart", { items: [{ productId: "plain", quantity: 0 }] }, "Silpo cart: remove “Plain milk”"],
    [
      "silpo_sync_cart",
      { items: [{ productId: "plain", quantity: 3, companyId: "co-1", branchId: "br-1" }] },
      "Silpo cart: “Plain milk” × 3"
    ],
    [
      "silpo_sync_cart",
      {
        items: [
          { productId: "salmon", quantity: 0 },
          { productId: "plain", quantity: 3 }
        ]
      },
      "Silpo cart: remove “Salmon fillet”, “Plain milk” × 3"
    ],
    [
      "silpo_sync_cart",
      { items: [{ productId: "plain", quantity: 0 }], mode: "set" },
      "Silpo cart: remove “Plain milk”"
    ],
    ["silpo_sync_cart", { items: [{ productId: "plain", quantity: 2 }], mode: "fill" }, "Silpo cart: “Plain milk” × 2"],
    ["update_kitchen_notes", { change: { _tag: "Add", text: "No nuts" } }, "Save the note “No nuts”"],
    ["update_kitchen_notes", { change: { _tag: "Remove", id: noteId, version: 1 } }, "Delete the note “No pork”"],
    ["import_recipe_from_url", { url: "https://example.org/soup" }, "Import the recipe from https://example.org/soup"]
  ])("names the target of %s", (tool, input, label) => {
    expect(describeIn(tool, input)?.label).toBe(label)
  })

  it("names the week whose shopping list it rebuilds, and warns what that drops", () => {
    const description = describeIn("generate_shopping_list", { weekStart: week })
    expect(description?.label).toContain("Jan 4")
    expect(description?.lines).toEqual([en.chat.proposal.rebuildHint])
  })

  it("shows each line a list change touches, in Ukrainian", () => {
    const items = [
      { name: "Milk", amount: { quantity: 1, unit: "l" } },
      { name: "Eggs", amount: null }
    ]
    expect(describeIn("update_shopping_list_items", { ...list, items }, { locale: "uk" })).toEqual({
      label: "Змінити список покупок: Eggs, Milk",
      lines: ["Додати: Eggs", "Milk: 500 мл → 1 л"]
    })
  })

  it.each([
    ["a recipe the app does not know", "delete_recipe", { id: noteId, version: 1 }],
    ["an empty slot", "remove_meal_slot", { ...slot, day: 3 }],
    ["another version of the list", "update_shopping_list_items", { ...list, version: 2, items: [] }],
    ["a cart product with no name", "silpo_sync_cart", { items: [{ productId: "other", quantity: 0 }] }],
    ["a fill that cannot remove", "silpo_sync_cart", { items: [{ productId: "plain", quantity: 0 }], mode: "fill" }],
    [
      "a note the chat never showed",
      "update_kitchen_notes",
      { change: { _tag: "Remove", id: planIds.slot, version: 1 } }
    ],
    ["a tool that is not listed", "revert_checkpoint", { checkpointId: planIds.checkpoint }],
    ["arguments it does not expect", "delete_recipe", { id: planIds.recipe, version: 1, all: true }]
  ])("is not described for %s", (_case, tool, input) => {
    expect(describeIn(tool, input)).toBeUndefined()
  })

  it("needs the week before it can name a slot", () => {
    expect(describeIn("remove_meal_slot", slot, { known: nothingKnown })).toBeUndefined()
  })
})
