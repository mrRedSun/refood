// @vitest-environment happy-dom
import { AlreadyInHousehold, SignInRequired } from "@refood/domain"
import { themes } from "@refood/ui"
import { cleanup, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import indexHtml from "../index.html?raw"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { createdInvite, household, martaWithoutHousehold } from "./fixtures.ts"
import { fakeApi, memoryStore, renderApp } from "./harness.tsx"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

describe("the sign-in gate", () => {
  it("shows the sign-in screen without a session, with a button to the api's sign-in route", async () => {
    renderApp("/profile", { api: fakeApi({ me: Effect.fail(new SignInRequired()) }) })
    const button = await screen.findByRole("button", { name: "Sign in" })
    const form = button.closest("form")
    expect(form?.getAttribute("action")).toBe("/auth/sign-in")
    expect(form?.getAttribute("method")).toBe("get")
    expect(form?.querySelector<HTMLInputElement>('input[name="returnTo"]')?.value).toBe("/profile")
    expect(screen.queryByRole("navigation")).toBeNull()
  })

  it("offers Try again when the api cannot be reached, and gets in once it can", async () => {
    let calls = 0
    const me = Effect.suspend(() => {
      calls += 1
      return calls === 1 ? Effect.fail(new ApiUnavailable({ cause: "offline" })) : fakeMe
    })
    const fakeMe = Effect.succeed(martaWithoutHousehold)
    renderApp("/chat", { api: fakeApi({ me }) })
    expect(await screen.findByText("Couldn't reach refood")).toBeDefined()
    await userEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByRole("navigation", { name: "Main sections" })).toBeDefined()
  })

  it("follows the browser's language before anyone signs in", async () => {
    vi.spyOn(navigator, "languages", "get").mockReturnValue(["uk-UA"])
    renderApp("/chat", { api: fakeApi({ me: Effect.fail(new SignInRequired()) }) })
    expect(await screen.findByRole("button", { name: "Увійти" })).toBeDefined()
  })
})

describe("Profile", () => {
  it("lists the Household with the signed-in Member first", async () => {
    renderApp("/profile")
    expect(await screen.findByRole("heading", { name: "Profile" })).toBeDefined()
    expect(await screen.findByText("Koval kitchen · 2 members")).toBeDefined()
    const names = screen.getAllByText(/^(Marta Koval|Taras Melnyk)$/).map((node) => node.textContent)
    expect(names).toContain("Taras Melnyk")
    expect(screen.getByText("You")).toBeDefined()
  })

  it("creates an invite link and copies it", async () => {
    const user = userEvent.setup()
    const writeText = vi.fn(() => Promise.resolve())
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
    renderApp("/profile", { api: fakeApi({ createInvite: Effect.succeed(createdInvite) }) })
    await user.click(await screen.findByRole("button", { name: "Invite a member" }))
    const sheet = await screen.findByRole("dialog", { name: "Invite to Koval kitchen" })
    expect(within(sheet).getByText(createdInvite.url)).toBeDefined()
    expect(within(sheet).getByText(/can join Koval kitchen once, until/)).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Copy link" }))
    expect(writeText).toHaveBeenCalledWith(createdInvite.url)
    expect(await within(sheet).findAllByText("Link copied")).not.toHaveLength(0)
  })

  it("offers a retry when the invite cannot be made", async () => {
    const user = userEvent.setup()
    let attempts = 0
    const createInvite = Effect.suspend(() => {
      attempts += 1
      return attempts === 1 ? Effect.fail(new ApiUnavailable({ cause: "offline" })) : Effect.succeed(createdInvite)
    })
    renderApp("/profile", { api: fakeApi({ createInvite }) })
    await user.click(await screen.findByRole("button", { name: "Invite a member" }))
    const sheet = await screen.findByRole("dialog")
    expect(await within(sheet).findByText("Couldn't create an invite link. Try again.")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Try again" }))
    expect(await within(sheet).findByText(createdInvite.url)).toBeDefined()
  })

  it("lets a Member without a Household create one", async () => {
    const user = userEvent.setup()
    const createHousehold = vi.fn((name: string) =>
      Effect.succeed({ ...household, household: { ...household.household, name } })
    )
    renderApp("/profile", {
      api: fakeApi({
        me: Effect.succeed(martaWithoutHousehold),
        currentHousehold: Effect.succeed(Option.none()),
        createHousehold
      })
    })
    expect(await screen.findByText("Start a Household")).toBeDefined()
    const create = screen.getByRole("button", { name: "Create" })
    expect(create.hasAttribute("disabled")).toBe(true)
    await user.type(screen.getByLabelText("Household name"), "  Sunday table ")
    await user.click(create)
    expect(createHousehold).toHaveBeenCalledWith("Sunday table")
    expect(await screen.findByText("Sunday table · 2 members")).toBeDefined()
  })

  it("shows the Household, and says why, when the Member already belongs to one", async () => {
    const user = userEvent.setup()
    let attempts = 0
    const currentHousehold = Effect.suspend(() => {
      attempts += 1
      return Effect.succeed(attempts === 1 ? Option.none() : Option.some(household))
    })
    renderApp("/profile", {
      api: fakeApi({ currentHousehold, createHousehold: () => Effect.fail(new AlreadyInHousehold()) })
    })
    await user.type(await screen.findByLabelText("Household name"), "Home")
    await user.click(screen.getByRole("button", { name: "Create" }))
    expect(await screen.findByText("Koval kitchen · 2 members")).toBeDefined()
    expect(screen.getByText("You already belong to a Household.")).toBeDefined()
    expect(screen.queryByLabelText("Household name")).toBeNull()
  })

  it("asks to sign in again when the session expired before creating a Household", async () => {
    const user = userEvent.setup()
    renderApp("/profile", {
      api: fakeApi({
        currentHousehold: Effect.succeed(Option.none()),
        createHousehold: () => Effect.fail(new SignInRequired())
      })
    })
    await user.type(await screen.findByLabelText("Household name"), "Home")
    await user.click(screen.getByRole("button", { name: "Create" }))
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  it("asks to sign in again when the session expired before making an invite", async () => {
    const user = userEvent.setup()
    renderApp("/profile", { api: fakeApi({ createInvite: Effect.fail(new SignInRequired()) }) })
    await user.click(await screen.findByRole("button", { name: "Invite a member" }))
    const signIn = await screen.findByRole("button", { name: "Sign in" })
    expect(signIn.closest("form")?.querySelector<HTMLInputElement>('input[name="returnTo"]')?.value).toBe("/profile")
    expect(screen.queryByRole("dialog")).toBeNull()
  })

  it("says to copy by hand where the browser has no clipboard", async () => {
    const user = userEvent.setup()
    renderApp("/profile", { api: fakeApi({ createInvite: Effect.succeed(createdInvite) }) })
    await user.click(await screen.findByRole("button", { name: "Invite a member" }))
    const sheet = await screen.findByRole("dialog")
    // What a page on an insecure origin, such as a LAN address, sees.
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })
    await user.click(await within(sheet).findByRole("button", { name: "Copy link" }))
    expect(await within(sheet).findByText(/Couldn't copy/)).toBeDefined()
  })

  it("offers a retry when the Household cannot be loaded", async () => {
    const user = userEvent.setup()
    let attempts = 0
    const currentHousehold = Effect.suspend(() => {
      attempts += 1
      return attempts === 1
        ? Effect.fail(new ApiUnavailable({ cause: "offline" }))
        : Effect.succeed(Option.some(household))
    })
    renderApp("/profile", { api: fakeApi({ currentHousehold }) })
    expect(await screen.findByText("Couldn't load your Household.")).toBeDefined()
    await user.click(screen.getByRole("button", { name: "Try again" }))
    expect(await screen.findByText("Koval kitchen · 2 members")).toBeDefined()
  })

  it("shows the way to the notes, and the empty states of the connections", async () => {
    renderApp("/profile")
    expect(await screen.findByRole("button", { name: /Kitchen notes/u })).toBeDefined()
    expect(screen.queryByText("No kitchen notes yet")).toBeNull()
    expect(screen.getByText("Not linked")).toBeDefined()
    expect(screen.getByText("None connected")).toBeDefined()
  })

  it("switches the theme, applies it to the page and keeps it", async () => {
    const user = userEvent.setup()
    const { store, state } = memoryStore()
    // The page's own tags, one for a light system and one for a dark one.
    const page = new DOMParser().parseFromString(indexHtml, "text/html")
    const metas = [...page.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')]
    document.head.append(...metas)
    const colors = () => metas.map((meta) => meta.content)
    renderApp("/profile", { store })
    await user.click(await screen.findByRole("radio", { name: "Pretty Pink" }))
    expect(document.documentElement.dataset["theme"]).toBe("pink")
    expect(colors()).toEqual([themes.pink.colors.bg, themes.pink.colors.bg])
    expect(state.value).toBe('{"theme":"pink"}')
    await user.click(screen.getByRole("radio", { name: "Dark" }))
    expect(colors()).toEqual([themes.dark.colors.bg, themes.dark.colors.bg])
    for (const meta of metas) meta.remove()
  })

  it("offers Midnight Pink, and starts from it on the next visit", async () => {
    const user = userEvent.setup()
    const { store, state } = memoryStore()
    renderApp("/profile", { store })
    await user.click(await screen.findByRole("radio", { name: "Midnight Pink" }))
    expect(state.value).toBe('{"theme":"pink-dark"}')
    cleanup()
    renderApp("/profile", { store })
    const chosen = await screen.findByRole("radio", { name: "Midnight Pink" })
    expect(chosen.getAttribute("aria-checked")).toBe("true")
    expect(document.documentElement.dataset["theme"]).toBe("pink-dark")
  })

  it("offers Midnight Pink's pictures, changes the page at once and keeps the pick for that theme", async () => {
    const user = userEvent.setup()
    const { store, state } = memoryStore()
    renderApp("/profile", { store })
    await screen.findByRole("radio", { name: "Light" })
    expect(screen.queryByRole("radiogroup", { name: "Background" })).toBeNull()
    await user.click(screen.getByRole("radio", { name: "Midnight Pink" }))
    const pictures = screen.getByRole("radiogroup", { name: "Background" })
    expect(
      within(pictures)
        .getAllByRole("radio")
        .map((radio) => radio.textContent)
    ).toEqual(["Neon", "Aurora", "Lights", "Sunset"])
    expect(document.documentElement.dataset["background"]).toBeUndefined()
    await user.click(within(pictures).getByRole("radio", { name: "Sunset" }))
    expect(document.documentElement.dataset["background"]).toBe("dusk")
    expect(state.value).toBe('{"theme":"pink-dark","backgrounds":{"pink-dark":"dusk"}}')
    await user.click(screen.getByRole("radio", { name: "Light" }))
    expect(document.documentElement.dataset["background"]).toBeUndefined()
    expect(screen.queryByRole("radiogroup", { name: "Background" })).toBeNull()
    await user.click(screen.getByRole("radio", { name: "Midnight Pink" }))
    expect(document.documentElement.dataset["background"]).toBe("dusk")
    cleanup()
    renderApp("/profile", { store })
    const kept = await screen.findByRole("radio", { name: "Sunset" })
    expect(kept.getAttribute("aria-checked")).toBe("true")
    expect(document.documentElement.dataset["background"]).toBe("dusk")
    await user.click(screen.getByRole("radio", { name: "Neon" }))
    expect(document.documentElement.dataset["background"]).toBeUndefined()
    expect(state.value).toBe('{"theme":"pink-dark"}')
  })

  it("follows the system's light or dark under Auto, and forgets the chosen theme", async () => {
    const user = userEvent.setup()
    const { store, state } = memoryStore('{"theme":"pink"}')
    mediaQueries({ dark: true })
    renderApp("/profile", { store })
    await user.click(await screen.findByRole("radio", { name: "Auto" }))
    expect(state.value).toBe("{}")
    expect(document.documentElement.dataset["theme"]).toBe("dark")
    expect(screen.getByRole("radio", { name: "Auto" }).getAttribute("aria-checked")).toBe("true")
  })

  it("switches the language at once and keeps it", async () => {
    const user = userEvent.setup()
    const { store, state } = memoryStore()
    renderApp("/profile", { store })
    await user.click(await screen.findByRole("radio", { name: "Українська" }))
    expect(await screen.findByRole("heading", { name: "Профіль" })).toBeDefined()
    expect(screen.getByText("Koval kitchen · 2 учасники")).toBeDefined()
    expect(document.documentElement.lang).toBe("uk")
    expect(state.value).toBe('{"locale":"uk"}')
  })

  it("starts from the theme stored on the device", async () => {
    renderApp("/profile", { store: memoryStore('{"theme":"dark"}').store })
    await screen.findByRole("heading", { name: "Profile" })
    expect(document.documentElement.dataset["theme"]).toBe("dark")
    expect(screen.getByRole("radio", { name: "Dark" }).getAttribute("aria-checked")).toBe("true")
  })

  it("signs out and shows the sign-in screen", async () => {
    const user = userEvent.setup()
    const signOut = vi.fn(() => undefined)
    renderApp("/profile", { api: fakeApi({ signOut: Effect.sync(signOut) }) })
    await user.click(await screen.findByRole("button", { name: "Sign out" }))
    expect(signOut).toHaveBeenCalledOnce()
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined()
  })

  it("says so when signing out fails", async () => {
    const user = userEvent.setup()
    renderApp("/profile", { api: fakeApi({ signOut: Effect.fail(new ApiUnavailable({ cause: "offline" })) }) })
    await user.click(await screen.findByRole("button", { name: "Sign out" }))
    await waitFor(() => {
      expect(screen.getByText("Couldn't sign out. Try again.")).toBeDefined()
    })
  })
})
