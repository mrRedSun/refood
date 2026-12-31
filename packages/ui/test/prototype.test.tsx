// @vitest-environment happy-dom
import { render, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { beforeEach, describe, expect, it } from "vitest"
import { App } from "../playground/App.tsx"
import { readViewState, writeViewState } from "../playground/url.ts"
import { setupComponentTests } from "./setup.ts"

setupComponentTests()

beforeEach(() => {
  // The prototype keeps its view in the query string; each test starts from the default view.
  window.history.replaceState(null, "", "/")
})

const tab = (name: string) => within(screen.getByRole("navigation")).getByRole("button", { name })

describe("prototype", () => {
  it("reads and writes the view from the query string", () => {
    expect(readViewState("?tab=plan&theme=pink&lang=en")).toEqual({ tab: "plan", theme: "pink", locale: "en" })
    expect(readViewState("?tab=nope&theme=neon")).toEqual({ tab: "chat", theme: "light", locale: "uk" })
    expect(writeViewState({ tab: "recipes", theme: "dark", locale: "uk" })).toBe("?tab=recipes&theme=dark&lang=uk")
  })

  it("shows all four tabs and switches theme and language", async () => {
    render(<App />)
    expect(screen.getByRole("heading", { name: "Шеф" })).toBeDefined()
    expect(screen.getByRole("button", { name: "Скасувати" })).toBeDefined()

    await userEvent.click(tab("Рецепти"))
    expect(await screen.findByRole("heading", { name: "Рецепти" })).toBeDefined()
    expect(await screen.findByRole("button", { name: /Сирники/ })).toBeDefined()

    await userEvent.click(tab("План"))
    expect(await screen.findByRole("heading", { name: "План на тиждень" })).toBeDefined()

    await userEvent.click(tab("Профіль"))
    await userEvent.click(await screen.findByRole("radio", { name: "Темна" }))
    expect(document.documentElement.dataset["theme"]).toBe("dark")
    await userEvent.click(screen.getByRole("radio", { name: "English" }))
    await waitFor(() => {
      expect(document.documentElement.lang).toBe("en")
    })
    expect(tab("Profile").getAttribute("aria-current")).toBe("page")
  })

  it("opens a recipe from chat and starts cooking", async () => {
    render(<App />)
    await userEvent.click(screen.getByRole("button", { name: /Деруни/ }))
    const sheet = await screen.findByRole("dialog", { name: "Деруни зі сметаною" })
    await userEvent.click(within(sheet).getByRole("button", { name: "Більше порцій" }))
    expect(within(sheet).getByText("4 порції")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Почати готувати" }))
    expect(await screen.findByRole("button", { name: "Завершити готування" })).toBeDefined()
    expect(screen.getAllByRole("timer").length).toBeGreaterThan(0)
  })

  it("shows the Silpo cart change on the Plan tab with its own Undo, not only in the toast", async () => {
    render(<App />)
    await userEvent.click(tab("План"))
    await userEvent.click(await screen.findByRole("button", { name: /Список покупок ·/ }))
    const sheet = await screen.findByRole("dialog", { name: "Список покупок" })
    await userEvent.click(within(sheet).getByRole("button", { name: "Додати в кошик Сільпо" }))
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })

    const change = (await screen.findByRole("heading", { name: /У кошику Сільпо/, level: 3 })).closest("section")
    if (change === null) throw new Error("the cart change has no card")
    const status = screen.getByRole("status")
    // The toast offers Undo as a shortcut; the card on the screen keeps it after the toast leaves.
    expect(within(status).getByRole("button", { name: "Скасувати" })).toBeDefined()
    await userEvent.click(within(change).getByRole("button", { name: "Скасувати" }))
    expect(within(change).getByText("Кошик повернуто до попереднього стану")).toBeDefined()
    expect(within(change).queryByRole("button", { name: "Скасувати" })).toBeNull()
  })
})
