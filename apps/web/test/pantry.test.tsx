// @vitest-environment happy-dom
import { AgentCheckpointId, PantryName, type PantryTold, PositiveQuantity } from "@refood/domain"
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakePantry, pantryItem } from "./pantryFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)("88888888-1111-4222-8333-444444444444")

const home = () =>
  fakePantry([
    pantryItem(1, "Milk", "fridge", { quantity: 1000, unit: "ml" }),
    pantryItem(2, "Eggs", "fridge", { quantity: 10, unit: "piece" }),
    pantryItem(3, "Dumplings", "freezer", { quantity: 1500, unit: "g" }),
    pantryItem(4, "Salt", "spices", "onHand")
  ])

const open = (path: string, pantry = home(), overrides: Parameters<typeof fakeApi>[0] = {}) => {
  const user = userEvent.setup()
  const rendered = renderApp(path, { api: fakeApi({ ...pantry.api, ...overrides }) })
  return { user, pantry, ...rendered }
}

/** The amounts on screen settle once the taps have been sent. */
const sentOnce = (pantry: ReturnType<typeof home>) =>
  waitFor(
    () => {
      expect(pantry.sent).toHaveLength(1)
    },
    { timeout: 3000 }
  )

describe.each([
  ["phone", false],
  ["desktop", true]
])("the Pantry on a %s", (_name, desktop) => {
  const setup = () => {
    if (desktop) mediaQueries({ desktop: true })
  }

  it("lists the items by place with their number and amounts", async () => {
    setup()
    open("/pantry")
    expect(await screen.findByRole("heading", { name: /Fridge.*2 items/u })).toBeDefined()
    expect(screen.getByRole("button", { name: "Change the amount of Dumplings: 1.5 kg" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Salt: On hand. Mark as Low" })).toBeDefined()
  })

  it("collects quick taps into one change, and undoes it from the notice", async () => {
    setup()
    const undo = vi.fn(() => Effect.succeed({ undoCheckpointId: checkpointId, cart: Option.none() }))
    const { user, pantry } = open("/pantry", home(), { undo })
    await user.click(await screen.findByRole("button", { name: "Change the amount of Eggs: 10 pcs" }))
    await user.click(screen.getByRole("button", { name: "More Eggs" }))
    await user.click(screen.getByRole("button", { name: "More Eggs" }))
    await user.click(screen.getByRole("button", { name: "Less Eggs" }))
    await sentOnce(pantry)
    expect(pantry.sent[0]).toMatchObject([{ _tag: "Set", version: 1, stock: { amount: { quantity: 11 } } }])
    expect(await screen.findByText("Eggs: 10 pcs → 11 pcs")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Undo" }))
    await waitFor(() => {
      expect(undo).toHaveBeenCalledWith(checkpointId)
    })
  })

  it("steps by the keyboard alone, and Escape puts the buttons away", async () => {
    setup()
    const { user, pantry } = open("/pantry")
    const amount = await screen.findByRole("button", { name: "Change the amount of Milk: 1 l" })
    amount.focus()
    await user.keyboard("{Enter}")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More Milk" }))
    await user.keyboard("{Enter}{Escape}")
    const after = await screen.findByRole("button", { name: "Change the amount of Milk: 1.1 l" })
    expect(document.activeElement).toBe(after)
    await sentOnce(pantry)
  })

  it("turns a staple through its levels with one tap each", async () => {
    setup()
    const { user, pantry } = open("/pantry")
    await user.click(await screen.findByRole("button", { name: "Salt: On hand. Mark as Low" }))
    await user.click(screen.getByRole("button", { name: "Salt: Low. Mark as Out" }))
    await sentOnce(pantry)
    expect(pantry.sent[0]).toMatchObject([{ stock: { _tag: "Staple", level: "out" } }])
  })

  it("adds items one after another, then edits and removes one", async () => {
    setup()
    const { user, pantry } = open("/pantry")
    await screen.findByRole("heading", { name: /Fridge/u })
    await user.click(screen.getByRole("button", { name: "Add item" }))
    const form = async () => (desktop ? screen.findByRole("complementary") : screen.findByRole("dialog"))
    const adding = await form()
    await user.type(within(adding).getByRole("textbox", { name: "Name" }), "Butter")
    await user.type(within(adding).getByRole("textbox", { name: "Amount" }), "200")
    await user.selectOptions(within(adding).getByRole("combobox", { name: "Unit" }), "g")
    await user.click(within(adding).getByRole("button", { name: "Save and add another" }))
    await waitFor(() => {
      expect(within(adding).getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("")
    })
    await user.type(within(adding).getByRole("textbox", { name: "Name" }), "Peas")
    await user.type(within(adding).getByRole("textbox", { name: "Amount" }), "0,5")
    await user.selectOptions(within(adding).getByRole("combobox", { name: "Unit" }), "kg")
    await user.selectOptions(within(adding).getByRole("combobox", { name: "Place" }), "freezer")
    await user.click(within(adding).getByRole("button", { name: "Save" }))
    expect(await screen.findByRole("button", { name: "Change the amount of Peas: 500 g" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Change the amount of Butter: 200 g" })).toBeDefined()

    await user.click(screen.getByRole("button", { name: "Edit Butter" }))
    const editing = await form()
    const name = within(editing).getByRole("textbox", { name: "Name" })
    await user.clear(name)
    await user.type(name, "Ghee")
    await user.click(within(editing).getByRole("button", { name: "Save" }))
    await user.click(await screen.findByRole("button", { name: "Edit Ghee" }))
    await user.click(within(await form()).getByRole("button", { name: "Remove from the Pantry" }))
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Edit Ghee" })).toBeNull()
    })
    expect(pantry.items().map((item) => item.name)).not.toContain("Ghee")
  })

  it("says why a change was refused, shows what is there now and lets it be repeated", async () => {
    setup()
    const { user, pantry } = open("/pantry")
    await user.click(await screen.findByRole("button", { name: "Change the amount of Eggs: 10 pcs" }))
    const eggs = pantry.items().find((item) => item.name === "Eggs")
    if (eggs === undefined) throw new Error("no Eggs")
    const four = { _tag: "Measured" as const, amount: { quantity: PositiveQuantity.make(4), unit: "piece" as const } }
    pantry.elsewhere([{ _tag: "Set", itemId: eggs.id, version: eggs.version, stock: four }])
    await user.click(screen.getByRole("button", { name: "More Eggs" }))
    const alert = await screen.findByRole("alert", undefined, { timeout: 3000 })
    expect(alert.textContent).toContain("Someone else changed Eggs first. It is now 4 pcs, fridge.")
    await user.click(within(alert).getByRole("button", { name: "Do it again" }))
    await waitFor(() => {
      expect(pantry.items().find((item) => item.name === "Eggs")?.stock).toMatchObject({ amount: { quantity: 5 } })
    })
  })
})

describe("the Pantry", () => {
  it("is the fourth tab of five", async () => {
    const { user, router } = open("/plan")
    const nav = await screen.findByRole("navigation", { name: "Main sections" })
    expect(
      within(nav)
        .getAllByRole("button")
        .map((button) => button.textContent)
    ).toEqual(["Chat", "Recipes", "Plan", "Pantry", "Profile"])
    await user.click(within(nav).getByRole("button", { name: "Pantry" }))
    expect(await screen.findByRole("heading", { level: 1, name: "Pantry" })).toBeDefined()
    expect(router.state.location.pathname).toBe("/pantry")
  })

  it("invites the Member to write what they have when it is empty", async () => {
    open("/pantry", fakePantry([]))
    expect(await screen.findByText("Your Pantry is empty")).toBeDefined()
  })

  it("searches by name and filters by place, and keeps both in the URL", async () => {
    const { user, router } = open("/pantry")
    await user.type(await screen.findByRole("searchbox", { name: "Search the Pantry" }), "egg")
    expect(screen.queryByRole("button", { name: "Edit Milk" })).toBeNull()
    await user.click(screen.getByRole("button", { name: "Freezer" }))
    expect(screen.getByText("Nothing found")).toBeDefined()
    expect(router.state.location.search).toEqual({ q: "egg", place: "freezer" })
    await user.click(screen.getByRole("button", { name: "Show everything" }))
    expect(screen.getByRole("button", { name: "Edit Milk" })).toBeDefined()
  })

  it("offers to try again when it could not be read", async () => {
    let tries = 0
    const pantry = Effect.suspend(() => {
      tries += 1
      return tries === 1 ? Effect.fail(new ApiUnavailable({ cause: "down" })) : Effect.succeed([])
    })
    const { user } = open("/pantry", home(), { pantry })
    await user.click(await screen.findByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Your Pantry is empty")).toBeDefined()
  })

  it("puts the amount back and says so when a change could not be saved", async () => {
    const changePantry = () => Effect.fail(new ApiUnavailable({ cause: "down" }))
    const { user } = open("/pantry", home(), { changePantry })
    await user.click(await screen.findByRole("button", { name: "Salt: On hand. Mark as Low" }))
    expect(
      await screen.findByText("The change wasn't saved. Check your connection and try again.", undefined, {
        timeout: 3000
      })
    ).toBeDefined()
    expect(screen.getByRole("button", { name: "Salt: On hand. Mark as Low" })).toBeDefined()
  })

  it("says why an item cannot be added to a full Pantry", async () => {
    const full = Array.from({ length: 500 }, (_, index) =>
      pantryItem(index + 1, `Jar ${String(index)}`, "pantry", "onHand")
    )
    const { user } = open("/pantry", fakePantry(full))
    await user.click(await screen.findByRole("button", { name: "Add item" }))
    const sheet = await screen.findByRole("dialog")
    expect(within(sheet).getByRole("alert").textContent).toContain("500 items at most")
    expect(within(sheet).getByRole<HTMLButtonElement>("button", { name: "Save" }).disabled).toBe(true)
  }, 20_000)
})

describe("the Pantry when things go wrong", () => {
  it("keeps taps made while the ones before are on their way, as one change after another", async () => {
    const pantry = home()
    const changePantry: WebApiShape["changePantry"] = (changes) =>
      Effect.sleep("300 millis").pipe(Effect.andThen(pantry.api.changePantry(changes)))
    const { user } = open("/pantry", pantry, { changePantry })
    await user.click(await screen.findByRole("button", { name: "Change the amount of Eggs: 10 pcs" }))
    await user.click(screen.getByRole("button", { name: "More Eggs" }))
    await new Promise((resolve) => setTimeout(resolve, 750))
    await user.click(screen.getByRole("button", { name: "More Eggs" }))
    await waitFor(
      () => {
        expect(pantry.sent).toHaveLength(2)
      },
      { timeout: 3000 }
    )
    expect(pantry.sent[1]).toMatchObject([{ version: 2, stock: { amount: { quantity: 12 } } }])
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("shows in the form what somebody else wrote, and saves the Member's change on a second try", async () => {
    const { user, pantry } = open("/pantry")
    await user.click(await screen.findByRole("button", { name: "Edit Milk" }))
    const sheet = await screen.findByRole("dialog")
    const milk = pantry.items().find((item) => item.name === "Milk")
    if (milk === undefined) throw new Error("no Milk")
    pantry.elsewhere([{ _tag: "Set", itemId: milk.id, version: milk.version, place: "freezer" }])
    const name = within(sheet).getByRole("textbox", { name: "Name" })
    await user.clear(name)
    await user.type(name, "Oat milk")
    await user.click(within(sheet).getByRole("button", { name: "Save" }))
    expect((await within(sheet).findByRole("alert")).textContent).toBe(
      "Someone else changed Milk first. It is now 1 l, freezer."
    )
    await user.click(within(sheet).getByRole("button", { name: "Save my change" }))
    await waitFor(() => {
      expect(pantry.items().find((item) => item.id === milk.id)).toMatchObject({ name: "Oat milk", place: "freezer" })
    })
  })

  it("says that an item somebody else removed is gone", async () => {
    const { user, pantry } = open("/pantry")
    const salt = pantry.items().find((item) => item.name === "Salt")
    if (salt === undefined) throw new Error("no Salt")
    await screen.findByRole("button", { name: "Edit Salt" })
    pantry.elsewhere([{ _tag: "Remove", itemId: salt.id, version: salt.version }])
    await user.click(screen.getByRole("button", { name: "Salt: On hand. Mark as Low" }))
    expect(await screen.findByText("Salt is no longer in the Pantry.", undefined, { timeout: 3000 })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Edit Salt" })).toBeNull()
  })

  it("can be read but not changed offline", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    open("/pantry")
    const amount = await screen.findByRole<HTMLButtonElement>("button", { name: "Change the amount of Milk: 1 l" })
    expect(amount.disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Add item" }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send to the chef" }).disabled).toBe(true)
  })
})

describe("the plain-words bar", () => {
  const field = () => screen.findByRole("textbox", { name: "Say what you bought, used or ran out of" })
  // On a phone Enter starts a new line, so the button sends.
  const tell = async (user: ReturnType<typeof open>["user"], words: string) => {
    await user.type(await field(), words)
    await user.click(screen.getByRole("button", { name: "Send to the chef" }))
  }

  it("sends the text, shows what changed with Undo, and clears the field", async () => {
    const pantry = home()
    const tellPantry = vi.fn<WebApiShape["tellPantry"]>(() =>
      Effect.map(
        pantry.api.changePantry([
          { _tag: "Add", name: PantryName.make("Butter"), stock: { _tag: "Staple", level: "onHand" } }
        ]),
        (result): PantryTold => ({ _tag: "Changed", ...result, words: Option.none() })
      ).pipe(Effect.orDie)
    )
    const { user } = open("/pantry", pantry, { tellPantry })
    await tell(user, "bought butter")
    expect(tellPantry).toHaveBeenCalledWith("bought butter", "en")
    expect(await screen.findByText("Added Butter, On hand")).toBeDefined()
    expect(screen.getByRole("button", { name: "Edit Butter" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Undo" })).toBeDefined()
    expect((await field()).textContent).toBe("")
  })

  it("shows the chef's question under the field and keeps the text", async () => {
    const tellPantry = () => Effect.succeed<PantryTold>({ _tag: "Unchanged", words: "How much milk?" })
    const { user } = open("/pantry", home(), { tellPantry })
    await tell(user, "milk")
    expect(await screen.findByText("How much milk?")).toBeDefined()
    expect(screen.getByDisplayValue("milk")).toBeDefined()
  })

  it("shows the chef at work, and keeps the text when it fails, across a change of tab", async () => {
    let fail: () => void = () => undefined
    const tellPantry = () =>
      Effect.callback<PantryTold, ApiUnavailable>((resume) => {
        fail = () => {
          resume(Effect.fail(new ApiUnavailable({ cause: "down" })))
        }
      })
    const { user } = open("/pantry", home(), { tellPantry })
    await tell(user, "ran out of eggs")
    expect(await screen.findByText("The chef is putting it away")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Plan" }))
    await screen.findByRole("heading", { name: "This week" })
    fail()
    await user.click(screen.getByRole("button", { name: "Pantry" }))
    expect(await screen.findByText(/Your text is still here/u)).toBeDefined()
    expect(screen.getByDisplayValue("ran out of eggs")).toBeDefined()
  })
})
