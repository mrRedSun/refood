// @vitest-environment happy-dom
import { AgentCheckpointId, AgentEvent, MemberId, RecipeId, Servings } from "@refood/domain"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema, Stream } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { RunProvider } from "../src/api/Run.tsx"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { LayoutProvider } from "../src/app/layout.tsx"
import { recipeBesideTalk } from "../src/features/chat/context.ts"
import { conversationReducer } from "../src/features/chat/turn.ts"
import { cookingKey } from "../src/features/cooking/model/keys.ts"
import { CookingScreen } from "../src/features/cooking/views/CookingScreen.tsx"
import { writeFor } from "../src/features/plan/placing.ts"
import { dropped } from "../src/features/recipes/model/dropped.ts"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { ids } from "./fixtures.ts"
import { fakeApi, renderApp, runOver } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { planIds, planKitchen, thread, weekView } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

const recipeId = RecipeId.make(planIds.recipe)

describe("placing a Recipe in the week", () => {
  it("adds a picked Recipe to the meal at its own servings", () => {
    const carried = { _tag: "Recipe", recipeId, title: "Borshch", servings: Servings.make(4) } as const
    expect(writeFor(carried, 2, "lunch")).toEqual(
      Option.some({ _tag: "Add", day: 2, meal: "lunch", recipeId: Option.some(recipeId), servings: 4 })
    )
  })
})

describe("cooking keys", () => {
  it("turns steps with the arrows and runs the timer with Space", () => {
    expect(cookingKey({ key: "ArrowRight", modified: false, focus: "control" })).toBe("next")
    expect(cookingKey({ key: "ArrowLeft", modified: false, focus: "page" })).toBe("previous")
    expect(cookingKey({ key: " ", modified: false, focus: "page" })).toBe("timer")
  })

  it("leaves a key to the control, field or dialog that uses it", () => {
    expect(cookingKey({ key: " ", modified: false, focus: "control" })).toBe("none")
    expect(cookingKey({ key: "ArrowLeft", modified: false, focus: "field" })).toBe("none")
    expect(cookingKey({ key: "ArrowRight", modified: false, focus: "dialog" })).toBe("none")
    expect(cookingKey({ key: "ArrowRight", modified: true, focus: "page" })).toBe("none")
  })
})

describe("what was dropped on the add form", () => {
  it("takes a photo before any text", () => {
    const photo = new File(["x"], "dinner.jpg", { type: "image/jpeg" })
    expect(dropped([photo], "https://example.com")).toEqual(Option.some({ _tag: "Photo", file: photo }))
  })

  it("tells a video link from a page link, past comment lines", () => {
    expect(dropped([], "# from a browser\nhttps://youtu.be/abc\n")).toEqual(
      Option.some({ _tag: "Link", mode: "video", link: "https://youtu.be/abc" })
    )
    expect(dropped([], " https://example.com/borshch ")).toEqual(
      Option.some({ _tag: "Link", mode: "link", link: "https://example.com/borshch" })
    )
  })

  it("takes nothing else", () => {
    expect(dropped([new File(["x"], "notes.pdf", { type: "application/pdf" })], "borshch")).toEqual(Option.none())
    expect(dropped([], "http://example.com")).toEqual(Option.none())
  })
})

describe("what a chat is about", () => {
  it("is the Recipe a reply proposes to change, and not one a card already shows", () => {
    const sent = conversationReducer([], {
      _tag: "Sent",
      key: 0,
      text: "What is for dinner?",
      photos: [],
      at: 0,
      seed: 1
    })
    expect(recipeBesideTalk(sent)).toEqual(Option.none())
    const card = Schema.decodeUnknownSync(AgentEvent)({
      _tag: "Card",
      id: "5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70",
      card: {
        _tag: "Recipe",
        recipeId,
        revisionId: "7a1c2b3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
        content: { title: "Borshch", locale: "en", servings: 4, ingredients: [], steps: [] },
        photo: null
      }
    })
    const proposal = Schema.decodeUnknownSync(AgentEvent)({
      _tag: "Proposal",
      action: { tool: "delete_recipe", input: { id: recipeId, version: 1 } }
    })
    const proposed = conversationReducer(sent, { _tag: "Event", key: 1, event: proposal, at: 100 })
    expect(recipeBesideTalk(proposed)).toEqual(Option.some(recipeId))
    const shown = conversationReducer(proposed, { _tag: "Event", key: 1, event: card, at: 100 })
    expect(recipeBesideTalk(shown)).toEqual(Option.none())
  })
})

describe("on a desktop", () => {
  beforeEach(() => {
    mediaQueries({ desktop: true })
  })

  const plan = "/plan?week=2027-01-04"

  it("shows the sidebar and the shopping list beside the week", async () => {
    renderApp(plan, { kitchen: planKitchen() })
    expect(await screen.findByRole("navigation", { name: "Main sections" })).toBeDefined()
    await userEvent.setup().click(await screen.findByRole("button", { name: "Shopping and recipes" }))
    expect(await screen.findByRole("button", { name: "Generate from week" })).toBeDefined()
    expect(document.documentElement.dataset["density"]).toBe("compact")
  })

  it("places a picked Recipe from the keyboard", async () => {
    const user = userEvent.setup()
    const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(plan, { api: fakeApi({ putSlots }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Shopping and recipes" }))
    await user.click(await screen.findByRole("radio", { name: "Recipes" }))
    await user.click(await screen.findByRole("button", { name: "Borshch" }))
    const target = await screen.findByRole("button", { name: /^Put Borshch into Dinner, Monday/u })
    target.focus()
    await user.keyboard("{Enter}")
    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({
      _tag: "Add",
      day: 0,
      meal: "dinner",
      recipeId: Option.some(recipeId)
    })
  })

  it("takes a pasted link into the add dialog", async () => {
    const user = userEvent.setup()
    renderApp("/recipes", { kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Add recipe" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.paste(window, {
      clipboardData: { files: [], getData: () => "https://youtu.be/abc" }
    })
    expect(await within(dialog).findByDisplayValue("https://youtu.be/abc")).toBeDefined()
  })

  it("closes the batch-add dialog after saving", async () => {
    const user = userEvent.setup()
    const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(plan, { api: fakeApi({ putSlots }), kitchen: planKitchen() })
    await user.click(await screen.findByRole("button", { name: "Plan a batch" }))
    const dialog = await screen.findByRole("dialog", { name: "Plan a batch" })
    await user.click(within(dialog).getByRole("button", { name: "Borshch" }))
    const [monday, tuesday] = within(within(dialog).getByRole("group", { name: "Days" })).getAllByRole("button")
    if (monday === undefined || tuesday === undefined) throw new Error("expected day buttons")
    await user.click(monday)
    await user.click(tuesday)
    await user.click(within(dialog).getByRole("button", { name: "Save" }))
    expect(putSlots).toHaveBeenCalledTimes(1)
    expect(putSlots.mock.calls[0]?.[1]).toMatchObject({ _tag: "Batch", recipeId })
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Plan a batch" })).toBeNull()
    })
  })

  it("keeps a finished timer Done when Space is pressed in Cooking Mode", async () => {
    const user = userEvent.setup()
    const start = new Date("2027-01-04T12:00:00Z").getTime()
    const clock = { now: start }
    const chime = { prime: vi.fn(), ring: vi.fn(), close: vi.fn() }
    render(
      <RunProvider run={runOver(fakeApi(), fakeKitchen())}>
        <I18nProvider locale="en">
          <LayoutProvider>
            <CookingScreen
              id={recipeIds.syrnyky}
              servings={Option.none()}
              language="en"
              onExit={vi.fn()}
              now={() => clock.now}
              chime={() => chime}
            />
          </LayoutProvider>
        </I18nProvider>
      </RunProvider>
    )
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
    await user.keyboard("{ArrowRight}")
    expect(await screen.findByText("Step 2 of 3")).toBeDefined()
    await user.keyboard(" ")
    expect(await screen.findByRole("button", { name: "Pause timer" })).toBeDefined()
    clock.now = start + 600_000
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(screen.getAllByText("Time is up").length).toBeGreaterThan(0)
    expect(chime.ring).toHaveBeenCalledTimes(1)

    await user.keyboard(" ")
    expect(screen.getAllByText("Time is up").length).toBeGreaterThan(0)
    expect(screen.queryByRole("button", { name: "Resume timer" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Start timer" })).toBeNull()

    await user.keyboard(" ")
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    expect(chime.ring).toHaveBeenCalledTimes(1)
  })

  it("hides the toolbar Attach button on a read-only shared thread", async () => {
    const shared = {
      ...thread,
      memberId: MemberId.make(ids.taras),
      sharedWithHousehold: true
    }
    renderApp(`/chat?thread=${shared.id}`, {
      api: fakeApi({ threads: Effect.succeed([shared]) }),
      kitchen: planKitchen()
    })
    expect(await screen.findByText("Another Member shared this chat. You can read it.")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Recipe from a link" })).toBeNull()
  })

  it("loads the chat context panel once on mount and refreshes plan and recipes after a turn", async () => {
    const user = userEvent.setup()
    const week = vi.fn<WebApiShape["week"]>((weekStart) => Effect.succeed(weekView(weekStart)))
    const list = vi.fn(() => Effect.succeed([]))
    const doneEvent = Schema.decodeUnknownSync(AgentEvent)({ _tag: "Done" })
    const turn = () => Stream.fromIterable([doneEvent])
    renderApp("/chat", {
      api: fakeApi({ week, turn }),
      kitchen: fakeKitchen({ recipes: { list } })
    })
    // The week is empty, so the panel waits to be asked for.
    await user.click(await screen.findByRole("button", { name: "Show details" }))
    expect(await screen.findByRole("button", { name: "Open the plan" })).toBeDefined()
    expect(week).toHaveBeenCalledTimes(1)
    expect(list).toHaveBeenCalledTimes(1)

    await user.type(screen.getByRole("textbox", { name: "Message to the chef" }), "Plan dinner")
    await user.click(screen.getByRole("button", { name: "Send" }))
    await waitFor(() => {
      expect(week).toHaveBeenCalledTimes(2)
      expect(list).toHaveBeenCalledTimes(2)
    })
  })

  it("opens the chat panel by itself only once the week has meals", async () => {
    renderApp("/chat", {
      api: fakeApi({ week: (weekStart) => Effect.succeed(weekView(weekStart, { planned: true })) }),
      kitchen: planKitchen()
    })
    expect(await screen.findByRole("button", { name: "Open the plan" })).toBeDefined()
    cleanup()

    renderApp("/chat", { kitchen: planKitchen() })
    expect(await screen.findByRole("button", { name: "Show details" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Open the plan" })).toBeNull()
  })

  it("renders the desktop toolbar when a recipe fails to load", async () => {
    renderApp(`/recipes/${recipeIds.syrnyky}`, {
      kitchen: fakeKitchen({
        recipes: {
          get: () => Effect.fail(new ApiUnavailable({ cause: "offline" }))
        }
      })
    })
    expect(await screen.findByRole("button", { name: "Try again" })).toBeDefined()
    const header = screen.getByRole("banner")
    expect(within(header).getByRole("button", { name: "Recipes" })).toBeDefined()
  })

  it("keeps the drop highlight when dragging across a cell's child element", async () => {
    renderApp(plan, {
      api: fakeApi({ week: (weekStart) => Effect.succeed(weekView(weekStart, { planned: true })) }),
      kitchen: planKitchen()
    })
    const cell = await screen.findByTestId("cell-0-dinner")
    const slotButton = within(cell).getByRole("button", { name: /Dinner on Monday/u })
    const draggable = slotButton.parentElement
    if (draggable === null) throw new Error("expected draggable slot wrapper")
    fireEvent.dragStart(draggable, {
      dataTransfer: { setData: vi.fn() }
    })
    fireEvent.dragOver(cell)
    expect(cell.className).toContain("ring-2")
    fireEvent(cell, new MouseEvent("dragleave", { bubbles: true, relatedTarget: slotButton }))
    expect(cell.className).toContain("ring-2")
    fireEvent(cell, new MouseEvent("dragleave", { bubbles: true, relatedTarget: document.body }))
    expect(cell.className).not.toContain("ring-2")
  })
})
