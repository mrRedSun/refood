// @vitest-environment happy-dom
import { RecipeContent } from "@refood/domain"
import { cleanup, render, screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import {
  ingredientIsLinked,
  ingredientTarget,
  linkingReducer,
  stepIsLinked,
  stepsStateAmounts,
  stepTarget,
  unlinked
} from "../src/features/recipes/model/linking.ts"
import { IngredientList } from "../src/features/recipes/parts/IngredientList.tsx"
import { MethodList } from "../src/features/recipes/parts/Method.tsx"
import { useLinking } from "../src/features/recipes/parts/useLinking.ts"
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
    { text: "Melt the butter.", timerSeconds: 60, title: "Melt", uses: [{ ingredient: 1 }] },
    { text: "Pour in the eggs.", timerSeconds: null, title: "Cook", uses: [{ ingredient: 0 }] }
  ]
})

describe("linking an ingredient with its steps", () => {
  it("works from either side", () => {
    const eggs = Option.some(ingredientTarget(0))
    expect(stepIsLinked(content, eggs, 1)).toBe(true)
    expect(stepIsLinked(content, eggs, 0)).toBe(false)
    expect(ingredientIsLinked(content, Option.some(stepTarget(0)), 1)).toBe(true)
    expect(ingredientIsLinked(content, Option.some(stepTarget(0)), 0)).toBe(false)
    expect(ingredientIsLinked(content, Option.none(), 0)).toBe(false)
  })

  it("keeps a tapped one until it is tapped again, and shows the pointed one over it", () => {
    const pinned = linkingReducer(unlinked, { _tag: "Toggled", target: ingredientTarget(0) })
    const pointed = linkingReducer(pinned, { _tag: "Pointed", target: stepTarget(1) })
    expect(linkingReducer(pointed, { _tag: "Left" })).toEqual(pinned)
    expect(linkingReducer(pointed, { _tag: "Toggled", target: ingredientTarget(0) })).toEqual(unlinked)
  })

  it("notices amounts written in a step's own words", () => {
    expect(stepsStateAmounts(content)).toBe(false)
    const steps = [{ text: "Додати 200 г борошна.", timerSeconds: Option.none() }]
    expect(stepsStateAmounts({ ...content, steps })).toBe(true)
  })
})

const Parts = () => {
  const linking = useLinking()
  return (
    <I18nProvider locale="en">
      <IngredientList content={content} linking={linking} />
      <MethodList content={content} linking={linking} timerKey="test" writtenFor={Option.none()} />
    </I18nProvider>
  )
}

const stepNamed = (name: RegExp) => screen.getByRole("button", { name }).closest("li")

describe("the ingredients and method of a Recipe", () => {
  it("highlight each other by mouse, and show only what is known", async () => {
    const user = userEvent.setup()
    render(<Parts />)
    const eggs = screen.getByRole("button", { name: "Eggs 3 pcs" })
    await user.hover(eggs)
    expect(stepNamed(/Cook$/)?.dataset["linked"]).toBe("")
    expect(stepNamed(/Melt$/)?.dataset["linked"]).toBeUndefined()
    const tip = screen.getByRole("tooltip")
    expect(within(tip).getByText("tofu")).toBeDefined()
    expect(within(tip).getByText("150 g")).toBeDefined()
    expect(within(tip).queryByText("Nutrition")).toBeNull()
    await user.unhover(eggs)
    expect(screen.queryByRole("tooltip")).toBeNull()
    cleanup()
  })

  it("pin by tap or keyboard, and let go on Escape", async () => {
    const user = userEvent.setup()
    render(<Parts />)
    const butter = screen.getByRole("button", { name: "Butter 10 g" })
    butter.focus()
    await user.keyboard("{Enter}")
    expect(butter.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByRole("region", { name: "Butter" })).toBeDefined()
    expect(stepNamed(/Melt$/)?.dataset["linked"]).toBe("")
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("region", { name: "Butter" })).toBeNull()
    expect(stepNamed(/Melt$/)?.dataset["linked"]).toBeUndefined()

    await user.pointer({ keys: "[TouchA]", target: screen.getByRole("button", { name: /Cook$/ }) })
    expect(screen.getByRole("button", { name: "Eggs 3 pcs" }).closest("div")?.dataset["linked"]).toBe("")
  })
})
