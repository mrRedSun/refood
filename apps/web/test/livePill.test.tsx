// @vitest-environment happy-dom
import { act, cleanup, screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Deferred, Effect } from "effect"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { nextFrame } from "../src/app/transitions/running.ts"
import { renderApp } from "./harness.tsx"
import { fakeKitchen, recipeIds, syrnyky } from "./kitchen.ts"
import { setupViewTests } from "./setup.ts"

const bell = vi.hoisted(() => ({ prime: vi.fn(), ring: vi.fn(), close: vi.fn() }))
vi.mock("../src/features/cooking/chime.ts", () => ({ createChime: () => bell }))

setupViewTests()

const start = new Date("2027-01-04T12:00:00Z").getTime()
const clock = { now: start }

beforeEach(() => {
  clock.now = start
  bell.ring.mockClear()
  vi.spyOn(Date, "now").mockImplementation(() => clock.now)
})

const open = (path: string, kitchen = fakeKitchen()) => ({ user: userEvent.setup(), ...renderApp(path, { kitchen }) })
const cookPath = (id: string) => `/recipes/${id}/cook`
const pill = () => screen.findByRole("button", { name: /Back to cooking/u })
const noPill = () => screen.queryByRole("button", { name: /Back to cooking/u })

/** Goes to step 2, starts its 5 minute timer and minimises. */
const leaveCooking = async (kitchen = fakeKitchen()) => {
  const app = open(cookPath(recipeIds.syrnyky), kitchen)
  await app.user.click(await screen.findByRole("button", { name: "Next step" }))
  await app.user.click(screen.getByRole("button", { name: "Start a timer for 5 min" }))
  await app.user.click(screen.getByRole("button", { name: "Minimise" }))
  await pill()
  await act(() => app.router.navigate({ to: "/" }))
  return app
}

const later = (ms: number) => {
  clock.now = start + ms
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"))
  })
}

describe("cooking left running", () => {
  it("rings on another screen, says what to do, and returns to the same step", async () => {
    const { user } = await leaveCooking()
    expect((await pill()).textContent).toContain("Step 2 of 3")
    later(60_000)
    expect(within(await pill()).getByRole("timer").textContent).toBe("4:00")
    later(600_000)
    expect(bell.ring).toHaveBeenCalledTimes(1)
    expect((await pill()).textContent).toContain("Time is up · step 2")
    await user.click(await pill())
    expect(await screen.findByText("Step 2 of 3")).toBeDefined()
  })

  it("is still there after a reload, until it is ended", async () => {
    await leaveCooking()
    cleanup()
    clock.now = start + 60_000
    const { user } = open("/")
    expect((await pill()).textContent).toContain("Step 2 of 3")
    expect(within(await pill()).getByRole("timer").textContent).toBe("4:00")
    await user.click(await pill())
    await user.click(await screen.findByRole("button", { name: "End cooking" }))
    const asked = await screen.findByRole("dialog", { name: "End cooking?" })
    await user.click(within(asked).getByRole("button", { name: "End cooking" }))
    await screen.findByRole("button", { name: "Start cooking" })
    expect(noPill()).toBeNull()
  })

  it("shows on a page under Profile too", async () => {
    const { router } = await leaveCooking()
    await act(() => router.navigate({ to: "/profile/kitchen-notes" }))
    expect(await screen.findByRole("heading", { name: "Kitchen notes" })).toBeDefined()
    expect((await pill()).textContent).toContain("Step 2 of 3")
  })

  it("offers to continue or start over on the Recipe's page", async () => {
    const { user, router } = await leaveCooking()
    await act(() => router.navigate({ to: "/recipes/$recipeId", params: { recipeId: recipeIds.syrnyky } }))
    // The preview has these buttons too, and loses them when the Recipe is read: wait for the menu.
    await screen.findByRole("button", { name: "More" })
    expect(screen.getByRole("button", { name: "Continue" })).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Start over" }))
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
  })

  it("takes a press that was down when the Recipe was read", async () => {
    const read = Deferred.makeUnsafe<null>()
    const held = { reads: false }
    const { user, router } = await leaveCooking(
      fakeKitchen({
        recipes: {
          get: () =>
            Effect.suspend(() => (held.reads ? Deferred.await(read) : Effect.succeed(null))).pipe(Effect.as(syrnyky))
        }
      })
    )
    held.reads = true
    await act(() => router.navigate({ to: "/recipes/$recipeId", params: { recipeId: recipeIds.syrnyky } }))
    const startOver = screen.getByRole("button", { name: "Start over" })
    await user.pointer({ keys: "[MouseLeft>]", target: startOver })
    await act(() => Effect.runPromise(Deferred.succeed(read, null)))
    // Longer than the page waits before it replaces the preview.
    await act(() => nextFrame().then(nextFrame).then(nextFrame).then(nextFrame))
    await user.pointer({ keys: "[/MouseLeft]", target: startOver })
    expect(await screen.findByText("Step 1 of 3")).toBeDefined()
  })

  it("is not lost by opening a second Recipe's cooking", async () => {
    const { user, router } = await leaveCooking()
    const second = () =>
      act(() => router.navigate({ to: "/recipes/$recipeId/cook", params: { recipeId: recipeIds.borshch } }))
    await second()
    await user.click(await screen.findByRole("button", { name: "Back to it" }))
    expect(await screen.findByText("Step 2 of 3")).toBeDefined()
    await second()
    await user.click(await screen.findByRole("button", { name: "End it and cook this" }))
    expect(await screen.findByText(/^Step 1 of/u)).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Minimise" }))
    expect((await pill()).textContent).toContain("Борщ")
  })
})
