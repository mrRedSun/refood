// @vitest-environment happy-dom
import { RecipeContent } from "@refood/domain"
import { cleanup, render, screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { linkingReducer, stepsStateAmounts, stepsUsing, unlinked } from "../src/features/recipes/model/linking.ts"
import { stepPace, unnamedUses } from "../src/features/recipes/model/steps.ts"
import { IngredientList } from "../src/features/recipes/parts/IngredientList.tsx"
import { MethodList } from "../src/features/recipes/parts/Method.tsx"
import { useChosen } from "../src/features/recipes/parts/useChosen.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const content = Schema.decodeUnknownSync(RecipeContent)({
  title: "Omelette",
  locale: "en",
  servings: 2,
  ingredients: [
    {
      name: "Eggs",
      amount: { quantity: 3, unit: "piece" },
      confidence: null,
      grams: 150,
      nutrition: null,
      substitutes: ["tofu"]
    },
    { name: "Butter", amount: { quantity: 10, unit: "g" }, confidence: null, grams: null, nutrition: null }
  ],
  steps: [
    {
      text: "Melt {{0|butter}}.",
      timerSeconds: 60,
      title: "Melt",
      uses: [{ ingredient: 1, amount: { quantity: 10, unit: "g" } }]
    },
    { text: "Pour in the eggs.", timerSeconds: null, title: "Cook", uses: [{ ingredient: 0 }] }
  ]
})

describe("linking an ingredient with its steps", () => {
  it("knows the steps an ingredient goes into", () => {
    expect(stepsUsing(content, 0)).toEqual([1])
    expect(stepsUsing(content, 1)).toEqual([0])
  })

  it("keeps a tapped one until it is tapped again, and shows the pointed one over it", () => {
    const pinned = linkingReducer(unlinked, { _tag: "Toggled", index: 0 })
    const pointed = linkingReducer(pinned, { _tag: "Pointed", index: 1 })
    expect(linkingReducer(pointed, { _tag: "Left" })).toEqual(pinned)
    expect(linkingReducer(pointed, { _tag: "Toggled", index: 0 })).toEqual(unlinked)
  })

  it("notices amounts written in a step's own words", () => {
    expect(stepsStateAmounts(content)).toBe(false)
    const steps = [{ text: "Додати 200 г борошна.", timerSeconds: Option.none() }]
    expect(stepsStateAmounts({ ...content, steps })).toBe(true)
  })

  it("lists after a sentence only what the sentence does not name", () => {
    expect(content.steps.map((step) => unnamedUses(step).length)).toEqual([0, 1])
  })

  it("takes a short step for work and a long or gentle one for waiting", () => {
    const step = (seconds: number) => ({ text: "Cook.", timerSeconds: Option.some(seconds) })
    expect(stepPace(step(180))).toBe("work")
    expect(stepPace(step(1200))).toBe("waiting")
    expect(stepPace({ ...step(180), heat: { _tag: "Hob", level: "low" } })).toBe("waiting")
  })
})

const Parts = () => {
  const chosen = useChosen()
  return (
    <I18nProvider locale="en">
      <IngredientList content={content} chosen={chosen} />
      <MethodList content={content} chosen={chosen} timerKey="test" writtenFor={Option.none()} />
    </I18nProvider>
  )
}

/** Whether the ingredient's words carry the marker, in the list and in the steps. */
const marked = (name: string): boolean => screen.getByRole("button", { name }).querySelector(".marker") !== null

describe("the ingredients and method of a Recipe", () => {
  it("mark an ingredient in the list and in its steps by mouse", async () => {
    const user = userEvent.setup()
    render(<Parts />)
    const butter = screen.getByRole("button", { name: "10 g Butter" })
    await user.hover(butter)
    expect(marked("10 g Butter")).toBe(true)
    expect(marked("10 g butter")).toBe(true)
    expect(marked("Eggs")).toBe(false)
    await user.unhover(butter)
    expect(marked("10 g butter")).toBe(false)
    cleanup()
  })

  it("pin by keyboard or touch, show only what is known, and let go on Escape", async () => {
    const user = userEvent.setup()
    render(<Parts />)
    const eggs = screen.getByRole("button", { name: "3 pcs Eggs" })
    eggs.focus()
    await user.keyboard("{Enter}")
    expect(eggs.getAttribute("aria-expanded")).toBe("true")
    expect(within(eggs).getByText("Instead: tofu")).toBeDefined()
    expect(within(eggs).getByText("Weight: 150 g")).toBeDefined()
    expect(within(eggs).queryByText(/Nutrition/)).toBeNull()
    expect(marked("Eggs")).toBe(true)
    await user.keyboard("{Escape}")
    expect(marked("Eggs")).toBe(false)

    await user.pointer({ keys: "[TouchA]", target: screen.getByRole("button", { name: "10 g butter" }) })
    expect(marked("10 g Butter")).toBe(true)
  })
})
