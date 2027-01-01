// @vitest-environment happy-dom
import { SilpoNotConfigured, SilpoOAuthUnavailable, SilpoSharedConflict, ServiceCause } from "@refood/domain"
import { screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import type { WebApiShape } from "../src/api/WebApi.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { hasCart, readSilpoReturn, silpoLink } from "../src/features/silpo/model.ts"
import { connectedStatus, ids, marta, silpoConnectionJson, silpoStatus } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { shoppingList } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const status = (json: unknown) => Effect.succeed(silpoStatus(json))
const notConfigured = status({ configured: false, own: null, householdShared: null })
const notConnected = status({ configured: true, own: null, householdShared: null })
const tarasShares = { ...silpoConnectionJson, memberId: ids.taras, sharedWithHousehold: true }
const address = new URL("https://silpo.example.org/authorize?state=test")

const withList = (overrides: Partial<WebApiShape>) =>
  fakeApi({ currentList: Effect.succeed(Option.some(shoppingList())), ...overrides })

describe("where a Member stands with Silpo", () => {
  const link = (json: unknown) => silpoLink(silpoStatus(json), marta.id)

  it("tells their own cart from the one the Household shares", () => {
    expect(link({ configured: false, own: null, householdShared: null })._tag).toBe("NotConfigured")
    expect(hasCart(link({ configured: true, own: null, householdShared: null }))).toBe(false)
    expect(hasCart(link({ configured: true, own: null, householdShared: tarasShares }))).toBe(true)
    const stale = { ...silpoConnectionJson, status: "ReauthorizationRequired" }
    expect(link({ configured: true, own: stale, householdShared: null })._tag).toBe("Reauthorize")
    expect(link({ configured: true, own: silpoConnectionJson, householdShared: tarasShares })).toEqual({
      _tag: "Connected",
      shared: false,
      otherShares: true
    })
  })

  it("reads how connecting ended from the address, and takes the note off", () => {
    const read = readSilpoReturn("/plan?view=shopping&silpo=connected")
    expect(Option.getOrThrow(read)).toEqual({ result: "connected", cause: Option.none(), rest: "/plan?view=shopping" })
    const refused = readSilpoReturn("/profile?silpo=failed&silpoCause=Refused")
    expect(Option.getOrThrow(refused).cause).toEqual(Option.some(ServiceCause.cases.Refused.make({})))
    expect(Option.isNone(readSilpoReturn("/profile?silpo=anything"))).toBe(true)
  })
})

describe("Silpo in Profile", () => {
  it("is quiet when the server has no Silpo", async () => {
    renderApp("/profile", { api: fakeApi({ silpoStatus: notConfigured }) })
    expect(await screen.findByText("Silpo isn't set up on this server.")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Connect Silpo" })).toBeNull()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("sends the Member to Silpo, to come back to Profile", async () => {
    const assign = vi.spyOn(window.location, "assign").mockImplementation(() => undefined)
    const silpoConnect = vi.fn(() => Effect.succeed(address))
    renderApp("/profile", { api: fakeApi({ silpoStatus: notConnected, silpoConnect }) })
    await userEvent.click(await screen.findByRole("button", { name: "Connect Silpo" }))
    expect(silpoConnect).toHaveBeenCalledWith("/profile")
    await waitFor(() => {
      expect(assign).toHaveBeenCalledWith(address.href)
    })
  })

  it.each([
    [
      new SilpoOAuthUnavailable({ failure: ServiceCause.cases.Silent.make({}) }),
      "Silpo isn't answering right now. Try again in a few minutes."
    ],
    [
      new SilpoOAuthUnavailable({ failure: ServiceCause.cases.Refused.make({}) }),
      "refood couldn't reach Silpo because of a fault on our side. Silpo and your account are not the cause. Trying again won't help until we fix it."
    ],
    [new SilpoNotConfigured(), "Silpo isn't set up on this server."]
  ])("says why connecting didn't start", async (failure, words) => {
    const silpoConnect = () => Effect.fail(failure)
    renderApp("/profile", { api: fakeApi({ silpoStatus: notConnected, silpoConnect }) })
    await userEvent.click(await screen.findByRole("button", { name: "Connect Silpo" }))
    expect(await screen.findByText(words)).toBeDefined()
  })

  it("shares the cart with the Household, and says when another Member already does", async () => {
    const silpoShare = vi.fn<WebApiShape["silpoShare"]>(() => Effect.fail(new SilpoSharedConflict()))
    renderApp("/profile", { api: fakeApi({ silpoShare }) })
    await userEvent.click(await screen.findByRole("switch", { name: "Share my cart with the Household" }))
    expect(silpoShare).toHaveBeenCalledWith(true)
    expect(await screen.findByText("Another Member already shares their cart with the Household.")).toBeDefined()
  })

  it("shows the switch on once the cart is shared", async () => {
    const shared = { ...silpoConnectionJson, sharedWithHousehold: true }
    const silpoShare = () => status({ configured: true, own: shared, householdShared: shared })
    renderApp("/profile", { api: fakeApi({ silpoShare }) })
    const toggle = await screen.findByRole("switch", { name: "Share my cart with the Household" })
    await userEvent.click(toggle)
    await waitFor(() => {
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    })
  })

  it("disconnects, then offers to connect again", async () => {
    let connected = true
    const current = Effect.suspend(() => (connected ? Effect.succeed(connectedStatus) : notConnected))
    const silpoDisconnect = Effect.sync(() => {
      connected = false
    })
    renderApp("/profile", { api: fakeApi({ silpoStatus: current, silpoDisconnect }) })
    await userEvent.click(await screen.findByRole("button", { name: "Disconnect Silpo" }))
    expect(await screen.findByRole("button", { name: "Connect Silpo" })).toBeDefined()
    expect(screen.getByText("Silpo disconnected")).toBeDefined()
  })

  it("offers to sign in again when Silpo asks for it", async () => {
    const own = { ...silpoConnectionJson, status: "ReauthorizationRequired" }
    renderApp("/profile", {
      api: fakeApi({ silpoStatus: status({ configured: true, own, householdShared: null }) })
    })
    expect(await screen.findByRole("button", { name: "Sign in to Silpo again" })).toBeDefined()
  })

  it("offers a retry when the status can't be read", async () => {
    let attempts = 0
    const flaky = Effect.suspend(() => {
      attempts += 1
      return attempts === 1 ? Effect.fail(new ApiUnavailable({ cause: "offline" })) : notConnected
    })
    renderApp("/profile", { api: fakeApi({ silpoStatus: flaky }) })
    expect(await screen.findByText("Couldn't check your Silpo connection.")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("button", { name: "Connect Silpo" })).toBeDefined()
  })
})

describe("coming back from Silpo", () => {
  it.each([
    ["connected", "Silpo is connected."],
    ["declined", "Silpo wasn't connected: access was declined."],
    ["expired", "That Silpo sign-in expired. Start it again."],
    ["failed", "Silpo couldn't be connected. Try again."]
  ])("says that it ended %s, once", async (result, words) => {
    const { router } = renderApp(`/profile?silpo=${result}`)
    expect(await screen.findByText(words)).toBeDefined()
    await waitFor(() => {
      expect(router.history.location.href).toBe("/profile")
    })
    await userEvent.click(screen.getByRole("button", { name: "Close" }))
    expect(screen.queryByText(words)).toBeNull()
  })

  it("speaks Ukrainian", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk-UA"])
    renderApp("/profile?silpo=connected", { api: fakeApi({ me: Effect.succeed({ ...marta, locale: "uk" }) }) })
    expect(await screen.findByText("Сільпо під’єднано.")).toBeDefined()
  })
})

describe("Silpo beside the shopping list", () => {
  const view = "/plan?view=shopping"

  it("is quiet when the server has no Silpo", async () => {
    renderApp(view, { api: withList({ silpoStatus: notConfigured }) })
    expect(await screen.findByText("Silpo isn't set up on this server.")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Sync to Silpo cart" })).toBeNull()
  })

  it("connects from there, to come back to the list", async () => {
    vi.spyOn(window.location, "assign").mockImplementation(() => undefined)
    const silpoConnect = vi.fn(() => Effect.succeed(address))
    renderApp(view, { api: withList({ silpoStatus: notConnected, silpoConnect }) })
    await userEvent.click(await screen.findByRole("button", { name: "Connect Silpo" }))
    expect(silpoConnect).toHaveBeenCalledWith("/plan?view=shopping")
  })

  it("fills the cart another Member shares", async () => {
    const shared = status({ configured: true, own: null, householdShared: tarasShares })
    renderApp(view, { api: withList({ silpoStatus: shared }) })
    expect(await screen.findByRole("button", { name: "Sync to Silpo cart" })).toBeDefined()
  })
})
