// @vitest-environment happy-dom
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router"
import { render, screen, within } from "@testing-library/react"
import { Effect, Option } from "effect"
import { describe, expect, it } from "vitest"
import { RunProvider } from "../src/api/Run.tsx"
import { ContextPanel } from "../src/features/chat/ContextPanel.tsx"
import { CookingScreen } from "../src/features/cooking/views/CookingScreen.tsx"
import { parseWeek } from "../src/features/plan/week.ts"
import { useWeek } from "../src/features/plan/useWeek.ts"
import { StepSentence } from "../src/features/recipes/parts/Method.tsx"
import { useChosen } from "../src/features/recipes/parts/useChosen.ts"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { fakeApi, runOver } from "./harness.tsx"
import { content, fakeKitchen, recipeIds, syrnyky } from "./kitchen.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

/** Flour was read from a video frame; curd cheese was written on the page. */
const framed = content({
  title: "Syrnyky",
  locale: "en",
  servings: 2,
  ingredients: [
    { name: "curd cheese", amount: { quantity: 400, unit: "g" }, confidence: null, grams: null, nutrition: null },
    {
      name: "flour",
      amount: { quantity: 3, unit: "tbsp" },
      confidence: { _tag: "FromFrame", media: "frame", index: 2 },
      grams: 30,
      nutrition: null
    }
  ],
  steps: [
    {
      text: "Mix {{0|the curd cheese}} with {{1|flour}}.",
      timerSeconds: null,
      uses: [
        { ingredient: 0, amount: { quantity: 400, unit: "g" } },
        { ingredient: 1, amount: { quantity: 3, unit: "tbsp" } }
      ]
    },
    { text: "Fry for 5 minutes on each side.", timerSeconds: null }
  ]
})

const unverified = "Unverified: read from a video frame"

const marks = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>("[data-confidence]")]

const Sentence = () => {
  const chosen = useChosen()
  const step = framed.steps[0]
  return step === undefined ? null : <StepSentence content={framed} step={step} chosen={chosen} />
}

describe("an unverified amount outside the ingredient list", () => {
  it("is marked inside a step's sentence, and only there", () => {
    render(
      <I18nProvider locale="en">
        <Sentence />
      </I18nProvider>
    )
    const paragraph = screen.getByRole("paragraph")
    expect(marks(paragraph).map((mark) => mark.dataset["confidence"])).toEqual(["unverified"])
    // Readable without colour: a screen reader hears it as part of the ingredient's name.
    expect(screen.getByRole("button", { name: `flour\u00a03\u00a0tbsp ${unverified}` })).toBeDefined()
    expect(screen.getByRole("button", { name: "the curd cheese\u00a0400\u00a0g" })).toBeDefined()
  })

  it("is marked in Cooking Mode's step", async () => {
    render(
      <RunProvider
        run={runOver(
          fakeApi(),
          fakeKitchen({ recipes: { get: () => Effect.succeed({ ...syrnyky, content: framed }) } })
        )}
      >
        <I18nProvider locale="en">
          <CookingScreen
            id={recipeIds.syrnyky}
            servings={Option.none()}
            language="en"
            onExit={() => undefined}
            now={() => 0}
            chime={() => ({ prime: () => undefined, ring: () => undefined, close: () => undefined })}
          />
        </I18nProvider>
      </RunProvider>
    )
    const flour = await screen.findByRole("button", { name: new RegExp(`^flour.*${unverified}$`, "u") })
    expect(marks(flour)).toHaveLength(1)
  })

  it("is marked in the panel beside the chat, in Ukrainian", async () => {
    const week = Option.getOrThrow(parseWeek("2027-01-04"))
    const Panel = () => (
      <ContextPanel
        recipe={Option.some(recipeIds.syrnyky)}
        week={week}
        meals={useWeek(week)}
        onClose={() => undefined}
      />
    )
    const root = createRootRoute({ component: Panel })
    const router = createRouter({ routeTree: root, history: createMemoryHistory() })
    render(
      <RunProvider
        run={runOver(
          fakeApi(),
          fakeKitchen({ recipes: { get: () => Effect.succeed({ ...syrnyky, content: framed }) } })
        )}
      >
        <I18nProvider locale="uk">
          <RouterProvider router={router} />
        </I18nProvider>
      </RunProvider>
    )
    const flour = (await screen.findByText("flour")).closest("li")
    if (flour === null) throw new Error("no flour line")
    expect(within(flour).getByText("Не перевірено: прочитано з кадру відео").className).toContain("sr-only")
    const cheese = screen.getByText("curd cheese").closest("li")
    if (cheese === null) throw new Error("no curd cheese line")
    expect(marks(cheese)).toEqual([])
  })
})
