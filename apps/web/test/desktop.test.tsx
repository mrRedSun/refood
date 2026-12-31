// @vitest-environment happy-dom
import { AgentCheckpointId, AgentEvent, RecipeId, Servings } from "@refood/domain"
import { fireEvent, screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { recipeInTalk } from "../src/features/chat/context.ts"
import { conversationReducer } from "../src/features/chat/turn.ts"
import { cookingKey } from "../src/features/cooking/model/keys.ts"
import { writeFor } from "../src/features/plan/placing.ts"
import { dropped } from "../src/features/recipes/model/dropped.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds, planKitchen } from "./planFixtures.ts"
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
  it("is the last Recipe a reply showed, and nothing before one comes up", () => {
    const sent = conversationReducer([], { _tag: "Sent", key: 0, text: "What is for dinner?" })
    expect(recipeInTalk(sent)).toEqual(Option.none())
    const card = Schema.decodeUnknownSync(AgentEvent)({
      _tag: "Card",
      card: { _tag: "Recipe", recipeId, title: "Borshch" }
    })
    const shown = conversationReducer(sent, { _tag: "Event", key: 1, event: card })
    expect(recipeInTalk(shown)).toEqual(Option.some(recipeId))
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
    expect(await screen.findByRole("button", { name: "Generate from week" })).toBeDefined()
    expect(document.documentElement.dataset["density"]).toBe("compact")
  })

  it("places a picked Recipe from the keyboard", async () => {
    const user = userEvent.setup()
    const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)(planIds.checkpoint)
    const putSlots = vi.fn<WebApiShape["putSlots"]>(() => Effect.succeed({ checkpointId }))
    renderApp(plan, { api: fakeApi({ putSlots }), kitchen: planKitchen() })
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
})
