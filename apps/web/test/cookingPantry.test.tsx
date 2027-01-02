// @vitest-environment happy-dom
import { AgentCheckpointId, PantryItem, Servings } from "@refood/domain"
import { act, render, screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RunProvider } from "../src/api/Run.tsx"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { KitchenProvider } from "../src/features/cooking/Kitchen.tsx"
import { CookingScreen } from "../src/features/cooking/views/CookingScreen.tsx"
import { PantryProvider } from "../src/features/pantry/PantryStore.tsx"
import { ShoppingListProvider } from "../src/features/plan/ShoppingListStore.tsx"
import { I18nProvider } from "../src/i18n/I18n.tsx"
import { ids, marta } from "./fixtures.ts"
import { fakeApi, runOver } from "./harness.tsx"
import { fakeKitchen, recipeIds } from "./kitchen.ts"
import { planIds } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const item = (id: string, name: string, quantity: number) =>
  Schema.decodeUnknownSync(PantryItem)({
    id,
    householdId: ids.household,
    name,
    place: "fridge",
    stock: { _tag: "Measured", amount: { quantity, unit: "g" } },
    version: 5
  })

/** Syrnyky takes 400 g of curd cheese for 2, and "sugar" only half matches the caster sugar. */
const held = [item(planIds.milk, "curd cheese", 1000), item(planIds.slot, "caster sugar", 500)]

const silentChime = () => ({ prime: () => undefined, ring: () => undefined, close: () => undefined })

const checkpointId = AgentCheckpointId.make(planIds.checkpoint)

/** Cooks for 4, and goes to the last step. */
const cookToTheEnd = async (api: Partial<WebApiShape>) => {
  const onExit = vi.fn()
  const user = userEvent.setup()
  render(
    <RunProvider run={runOver(fakeApi(api), fakeKitchen())}>
      <I18nProvider locale="en">
        <ShoppingListProvider>
          {/* Undo goes through the Pantry, which in the app is above every screen. */}
          <PantryProvider>
            <KitchenProvider member={marta.id} chime={silentChime}>
              <CookingScreen
                id={recipeIds.syrnyky}
                servings={Option.some(Servings.make(4))}
                language="en"
                plan={Option.none()}
                onExit={onExit}
                onResume={() => undefined}
              />
            </KitchenProvider>
          </PantryProvider>
        </ShoppingListProvider>
      </I18nProvider>
    </RunProvider>
  )
  await user.click(await screen.findByRole("button", { name: "Next step" }))
  await user.click(screen.getByRole("button", { name: "Next step" }))
  const finish = () => user.click(screen.getByRole("button", { name: "Done cooking" }))
  return { user, onExit, finish }
}

const online = (value: boolean) => {
  Object.defineProperty(navigator, "onLine", { value, configurable: true })
  act(() => {
    window.dispatchEvent(new Event(value ? "online" : "offline"))
  })
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "onLine")
})

describe("finishing with a Pantry", () => {
  it("offers twice the amounts when cooking for twice as many, and takes out what is confirmed", async () => {
    const changePantry = vi.fn<WebApiShape["changePantry"]>(() =>
      Effect.succeed({ checkpointId, items: [], changed: [] })
    )
    const { user, onExit, finish } = await cookToTheEnd({ pantry: Effect.succeed(held), changePantry })
    await finish()
    const sheet = await screen.findByRole("dialog")
    const amount = within(sheet).getByRole<HTMLInputElement>("textbox", { name: "Amount of Curd cheese" })
    expect(amount.value).toBe("800")
    expect(within(sheet).getByRole<HTMLInputElement>("checkbox", { name: /Caster sugar/ }).checked).toBe(false)
    expect(onExit).not.toHaveBeenCalled()

    await user.click(within(sheet).getByRole("button", { name: "Take out of Pantry" }))
    expect(changePantry).toHaveBeenCalledWith([
      { _tag: "Use", itemId: planIds.milk, version: 5, used: { _tag: "Part", amount: { quantity: 800, unit: "g" } } }
    ])
    expect(onExit).toHaveBeenCalled()
  })

  it("is skipped with one tap, changing nothing", async () => {
    const changePantry = vi.fn<WebApiShape["changePantry"]>()
    const { user, onExit, finish } = await cookToTheEnd({ pantry: Effect.succeed(held), changePantry })
    await finish()
    await user.click(await screen.findByRole("button", { name: "Skip" }))
    expect(onExit).toHaveBeenCalled()
    expect(changePantry).not.toHaveBeenCalled()
  })

  it("finishes as before when nothing matches clearly", async () => {
    const unsure = Effect.succeed([item(planIds.slot, "caster sugar", 500)])
    const { onExit, finish } = await cookToTheEnd({ pantry: unsure })
    await finish()
    expect(onExit).toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("finishes as before offline", async () => {
    const { onExit, finish } = await cookToTheEnd({ pantry: Effect.succeed(held) })
    online(false)
    await finish()
    expect(onExit).toHaveBeenCalled()
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
