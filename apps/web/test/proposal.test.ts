import { ItemMatch, KitchenNoteId, SilpoProductId } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  describeChange,
  nothingKnown,
  parseProposal,
  type Description,
  type Known
} from "../src/features/chat/proposal.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"
import { planIds, recipes, shoppingList, weekView } from "./planFixtures.ts"
import { parseWeek } from "../src/features/plan/model/week.ts"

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
          offers: new Map(),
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
    ["update_kitchen_notes", { change: { _tag: "Add", text: "No nuts" } }, "Save the note “No nuts”"],
    ["update_kitchen_notes", { change: { _tag: "Remove", id: noteId, version: 1 } }, "Delete the note “No pork”"],
    ["import_recipe_from_url", { url: "https://example.org/soup" }, "Import the recipe from https://example.org/soup"]
  ])("names the target of %s", (tool, input, label) => {
    expect(describeIn(tool, input)?.label).toBe(label)
  })

  const linesOf = (description: Description | undefined) =>
    (description?.cart ?? []).map(({ effect, title }) => `${effect._tag} ${title} ${String(effect.to)}`)

  it.each([
    [{ items: [{ productId: "plain", quantity: 0 }] }, "Remove from the Silpo cart", ["Removed Plain milk 0"]],
    [
      { items: [{ productId: "plain", quantity: 0 }], mode: "set" },
      "Remove from the Silpo cart",
      ["Removed Plain milk 0"]
    ],
    [
      { items: [{ productId: "plain", quantity: 3, companyId: "co-1", branchId: "br-1" }] },
      "Change the Silpo cart",
      ["Set Plain milk 3"]
    ],
    [{ items: [{ productId: "plain", quantity: 2 }], mode: "fill" }, "Change the Silpo cart", ["AtLeast Plain milk 2"]],
    [
      {
        items: [
          { productId: "plain", quantity: 1.5 },
          { productId: "salmon", quantity: 0 }
        ],
        mode: "set"
      },
      "Change the Silpo cart",
      ["Set Plain milk 1.5", "Removed Salmon fillet 0"]
    ]
  ])("keeps a cart change's button short and names each product with it", (input, label, lines) => {
    const description = describeIn("silpo_sync_cart", input)
    expect(description?.label).toBe(label)
    expect(linesOf(description)).toEqual(lines)
  })

  it("names all twelve products of a large cart change", () => {
    const titles = Array.from({ length: 12 }, (_, index) => `Продукт ${String(index + 1)}`)
    const items = titles.map((_, index) => ({ productId: `p${String(index)}`, quantity: index % 3 === 0 ? 0 : index }))
    const products = new Map(titles.map((title, index) => [SilpoProductId.make(`p${String(index)}`), title]))
    const change = Option.getOrThrow(parseProposal({ tool: "silpo_sync_cart", input: { items, mode: "set" } }))
    const description = Option.getOrThrow(
      describeChange(
        change,
        known,
        { notes: new Map(), suggestions: new Map(), offers: new Map(), products },
        { t: uk, locale: "uk" }
      )
    )
    expect(description.label).toBe("Змінити кошик Сільпо")
    expect(description.cart?.map(({ title }) => title)).toEqual(titles)
  })

  it("shows what the proposal kept, over what the conversation has shown since", () => {
    const change = Option.getOrThrow(
      parseProposal({ tool: "silpo_sync_cart", input: { items: [{ productId: "salmon", quantity: 0.5 }] } })
    )
    const offer = { weighted: true, price: 600, inStock: true }
    const description = describeChange(
      change,
      nothingKnown,
      { notes: new Map(), suggestions: new Map(), offers: new Map(), products: new Map() },
      { t: en, locale: "en" },
      Option.some({ products: [{ productId: salmon, title: "Salmon fillet", offer, inCart: 0 }] })
    )

    expect(Option.getOrThrow(description).cart).toEqual([
      { productId: salmon, title: "Salmon fillet", offer: Option.some(offer), effect: { _tag: "Added", to: 0.5 } }
    ])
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

describe("a proposed mark of a meal", () => {
  const mark = (input: Partial<Record<"slotId" | "state" | "eaten" | "reserve", Schema.Json>>) =>
    describeIn("mark_meal_slot", {
      weekStart: week,
      slotId: planIds.slot,
      state: null,
      eaten: null,
      reserve: null,
      ...input
    })

  it("names the dish and the meal it would mark eaten", () => {
    expect(mark({ eaten: true })?.label).toContain("as eaten: Dinner")
    expect(mark({ eaten: false })?.label).toContain("as not eaten")
  })

  it("shows every step and food it would keep", () => {
    const description = mark({
      state: { _tag: "Prepped", steps: [{ text: "Fry the cutlets", timerSeconds: 600 }] },
      reserve: [{ name: "cutlets", place: "fridge", amount: { quantity: 600, unit: "g" } }]
    })
    expect(description?.lines).toEqual(["Prepped", "1. Fry the cutlets", "Set aside: 600 g · cutlets"])
  })

  it("is not offered for a meal that is gone, or when it would change nothing", () => {
    expect(mark({ eaten: true, slotId: "9c1e3a5b-7d8f-4b2c-8d6e-8f0a2b4c6d70" })).toBeUndefined()
    expect(mark({})).toBeUndefined()
  })
})
