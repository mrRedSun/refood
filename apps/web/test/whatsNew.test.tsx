// @vitest-environment happy-dom
import { ReleaseNoteId, type Since, type WhatsNewChange, type WhatsNewSettings } from "@refood/domain"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { createInstallStore } from "../src/features/install/store.ts"
import { buildOf, isNewerBuild } from "../src/features/whatsNew/build.ts"
import { releaseNotes } from "../src/features/whatsNew/notes.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { recipeIds } from "./kitchen.ts"
import { thread } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

const noteAt = (index: number) => {
  const note = releaseNotes[index]
  if (note === undefined) throw new Error(`The list has no entry ${String(index)}`)
  return note
}

const newest = noteAt(0)
const seenUpTo = (index: number): Since => ({ _tag: "Seen", id: noteAt(index).id })

/** The api's side of one Member's mark, kept across renders as the database keeps it. */
const server = (since: Since, options: { readonly tell?: boolean; readonly failing?: boolean } = {}) => {
  let settings: WhatsNewSettings = { since, tell: options.tell ?? true }
  const saved: WhatsNewChange[] = []
  const api: Partial<WebApiShape> = {
    threads: Effect.succeed([thread]),
    whatsNew: Effect.sync(() => settings),
    changeWhatsNew: (change) =>
      Effect.suspend(() => {
        saved.push(change)
        if (options.failing === true) return Effect.fail(new ApiUnavailable({ cause: "down" }))
        settings = {
          since: change.seen === undefined ? settings.since : { _tag: "Seen", id: change.seen },
          tell: change.tell ?? settings.tell
        }
        return Effect.void
      })
  }
  return { api, saved }
}

const chat = `/chat?thread=${thread.id}`

const open = async (fake: Partial<WebApiShape>, path = chat, options: Parameters<typeof renderApp>[1] = {}) => {
  const view = renderApp(path, { api: fakeApi(fake), ...options })
  await screen.findByRole("navigation", { name: "Main sections" })
  return view
}

const dialog = () => screen.queryByRole("dialog", { name: "What's new" })
const found = () => screen.findByRole("dialog", { name: "What's new" })
const gone = () =>
  waitFor(() => {
    expect(dialog()).toBeNull()
  })

/** Long enough for the mark, the list's chunk and what follows from them. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))

const leaveField = () => {
  act(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  })
}

describe("telling what changed", () => {
  it("says nothing when the Member has seen the newest entry", async () => {
    const { api, saved } = server(seenUpTo(0))
    await open(api)
    await settle()
    expect(dialog()).toBeNull()
    expect(saved).toEqual([])
  })

  it("shows the one new entry, and marks it seen on closing", async () => {
    const { api, saved } = server(seenUpTo(1))
    await open(api)
    const box = await found()
    expect(
      within(box)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([newest.text.en])
    expect(within(box).queryByRole("button", { name: "All changes" })).toBeNull()
    await userEvent.click(within(box).getByRole("button", { name: "Got it" }))
    await gone()
    expect(saved).toEqual([{ seen: newest.id }])
  })

  it("shows at most five, and leads to the page for the rest", async () => {
    const { api, saved } = server(seenUpTo(8))
    const { router } = await open(api)
    const box = await found()
    expect(within(box).getAllByRole("listitem")).toHaveLength(5)
    await userEvent.click(within(box).getByRole("button", { name: "All changes" }))
    await gone()
    expect(router.state.location.pathname).toBe("/profile/whats-new")
    expect(await screen.findByText(noteAt(8).text.en)).not.toBeNull()
    expect(saved[0]).toEqual({ seen: newest.id })
  })

  it.each([
    ["Escape", () => userEvent.keyboard("{Escape}")],
    [
      "the scrim",
      () => {
        fireEvent.click(screen.getByTestId("sheet-scrim"))
        return Promise.resolve()
      }
    ],
    ["the close button", () => userEvent.click(screen.getByRole("button", { name: "Close" }))]
  ])("counts %s as seen", async (_, close) => {
    const { api, saved } = server(seenUpTo(1))
    await open(api)
    const box = await found()
    expect(box.contains(document.activeElement)).toBe(true)
    await close()
    await gone()
    expect(saved).toEqual([{ seen: newest.id }])
    expect(box.contains(document.activeElement)).toBe(false)
  })

  it("does not tell again once another device has", async () => {
    const { api } = server(seenUpTo(1))
    await open(api)
    await userEvent.click(within(await found()).getByRole("button", { name: "Got it" }))
    await gone()
    cleanup()
    await open(api)
    await settle()
    expect(dialog()).toBeNull()
  })

  it("says nothing to a new Member, and starts their mark at the newest entry", async () => {
    const { api, saved } = server({ _tag: "NewMember" })
    await open(api)
    await waitFor(() => {
      expect(saved).toEqual([{ seen: newest.id }])
    })
    expect(dialog()).toBeNull()
  })

  it("tells a Member from before the newest day's changes", async () => {
    const { api } = server({ _tag: "EarlierMember" })
    await open(api)
    const box = await found()
    const today = releaseNotes.filter((note) => note.date === newest.date)
    expect(within(box).getAllByRole("listitem")).toHaveLength(Math.min(5, today.length))
  })

  it("says nothing for an id that is not in the list any more", async () => {
    const { api, saved } = server({ _tag: "Seen", id: newest.id })
    await open({
      ...api,
      whatsNew: Effect.succeed({ since: { _tag: "Seen", id: ReleaseNoteId.make("rolled-back") }, tell: true })
    })
    await waitFor(() => {
      expect(saved).toEqual([{ seen: newest.id }])
    })
    expect(dialog()).toBeNull()
  })

  it("says nothing when switched off", async () => {
    const { api, saved } = server(seenUpTo(3), { tell: false })
    await open(api)
    await settle()
    expect(dialog()).toBeNull()
    expect(saved).toEqual([])
  })

  it("does not come back this visit when the mark cannot be saved, and the app works on", async () => {
    const { api, saved } = server(seenUpTo(1), { failing: true })
    const { router } = await open(api)
    await userEvent.click(within(await found()).getByRole("button", { name: "Got it" }))
    await gone()
    await act(() => router.navigate({ to: "/plan" }))
    await act(() => router.navigate({ to: "/chat" }))
    await settle()
    expect(dialog()).toBeNull()
    expect(saved).toHaveLength(1)
    expect(await screen.findByRole("textbox", { name: "Message to the chef" })).not.toBeNull()
  })

  it("says nothing when the mark cannot be read", async () => {
    await open({ whatsNew: Effect.fail(new ApiUnavailable({ cause: "down" })) })
    await settle()
    expect(dialog()).toBeNull()
  })
})

describe("waiting for a quiet moment", () => {
  const ready = () => server(seenUpTo(1)).api

  /** The mark is read only when let through, so the Member can get busy first. */
  const held = () => {
    const { promise, resolve } = Promise.withResolvers<WhatsNewSettings>()
    const release = async () => {
      resolve({ since: seenUpTo(1), tell: true })
      await settle()
    }
    return { api: { ...ready(), whatsNew: Effect.promise(() => promise) }, release }
  }

  it("waits while the chef is replying", async () => {
    const { api, release } = held()
    await open({ ...api, turn: () => Stream.never })
    await userEvent.type(await screen.findByRole("textbox", { name: "Message to the chef" }), "Hello")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    leaveField()
    await release()
    expect(dialog()).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Stop" }))
    leaveField()
    expect(await found()).not.toBeNull()
  })

  it("waits while someone is typing", async () => {
    const { api, release } = held()
    await open(api)
    await userEvent.click(await screen.findByRole("textbox", { name: "Message to the chef" }))
    await release()
    expect(dialog()).toBeNull()
    leaveField()
    expect(await found()).not.toBeNull()
  })

  it("waits during cooking", async () => {
    const { router } = renderApp(`/recipes/${recipeIds.syrnyky}/cook`, { api: fakeApi(ready()) })
    await screen.findByText("Step 1 of 3")
    await settle()
    expect(dialog()).toBeNull()
    await act(() => router.navigate({ to: "/plan" }))
    expect(await found()).not.toBeNull()
  })

  it("waits over an open sheet", async () => {
    const { api, release } = held()
    await open(api)
    await userEvent.click(await screen.findByRole("button", { name: "Add to the message" }))
    await userEvent.click(screen.getByRole("menuitem", { name: "Recipe from a link" }))
    const sheet = await screen.findByRole("dialog")
    leaveField()
    await release()
    expect(dialog()).toBeNull()
    await userEvent.click(within(sheet).getByRole("button", { name: "Close" }))
    expect(await found()).not.toBeNull()
  })
})

describe("the offer to install", () => {
  const offered = () => {
    const target = new EventTarget()
    const store = createInstallStore(target, { now: () => 0, standalone: () => false })
    target.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
        prompt: () => Promise.resolve(),
        userChoice: Promise.resolve({ outcome: "dismissed" })
      })
    )
    return store
  }
  const card = () => screen.queryByRole("region", { name: "Install refood" })

  it("waits for another visit when this one tells what changed", async () => {
    const install = offered()
    const { api } = server(seenUpTo(1))
    await open(api, chat, { install })
    const box = await found()
    expect(card()).toBeNull()
    await userEvent.click(within(box).getByRole("button", { name: "Got it" }))
    await gone()
    expect(card()).toBeNull()
    cleanup()
    await open(api, chat, { install })
    expect(await screen.findByRole("region", { name: "Install refood" })).not.toBeNull()
  })
})

describe("the switch in Profile and the page", () => {
  const theSwitch = () => screen.findByRole("switch", { name: "Tell me what's new after an update" })

  it("is on by default, turns off, and turns on again from now", async () => {
    const { api, saved } = server(seenUpTo(0))
    await open(api, "/profile")
    const toggle = await theSwitch()
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    await userEvent.click(toggle)
    expect(toggle.getAttribute("aria-checked")).toBe("false")
    await userEvent.click(toggle)
    await waitFor(() => {
      expect(saved).toEqual([{ tell: false }, { tell: true, seen: newest.id }])
    })
  })

  it("goes back and says so when the switch cannot be saved", async () => {
    const { api } = server(seenUpTo(0), { failing: true })
    await open(api, "/profile")
    const toggle = await theSwitch()
    await userEvent.click(toggle)
    expect(await screen.findByText("Could not save this. Try again.")).not.toBeNull()
    expect(toggle.getAttribute("aria-checked")).toBe("true")
  })

  it("opens the page, which lists every change by day and counts as seen", async () => {
    const { api, saved } = server(seenUpTo(3))
    const { router } = await open(api, "/profile")
    // The Member is on Profile, so the dialog is up first.
    await userEvent.click(within(await found()).getByRole("button", { name: "Got it" }))
    await gone()
    await userEvent.click(screen.getByRole("button", { name: "What's new" }))
    expect(await screen.findByRole("heading", { name: "January 1, 2027" })).not.toBeNull()
    expect(screen.getByRole("heading", { name: "December 31, 2026" })).not.toBeNull()
    expect(within(screen.getByRole("main")).getAllByRole("listitem")).toHaveLength(releaseNotes.length)
    expect(router.state.location.pathname).toBe("/profile/whats-new")
    expect(saved.at(-1)).toEqual({ seen: newest.id })
    await userEvent.click(screen.getByRole("button", { name: "Back to profile" }))
    expect(await theSwitch()).not.toBeNull()
  })

  it("puts no dialog over the page, on a desktop too", async () => {
    mediaQueries({ desktop: true })
    const { api, saved } = server(seenUpTo(3))
    renderApp("/profile/whats-new", { api: fakeApi(api) })
    expect(await screen.findByRole("heading", { name: "What's new" })).not.toBeNull()
    await settle()
    expect(dialog()).toBeNull()
    expect(saved).toEqual([{ seen: newest.id }])
  })
})

const page = (script: string) =>
  `<!doctype html><html><head><script type="module" crossorigin src="/assets/${script}"></script></head><body></body></html>`

describe("which build a page is", () => {
  it("is the hashed files it names", () => {
    const html = new DOMParser().parseFromString(page("index-abc.js"), "text/html")
    expect(buildOf(html)).toBe("/assets/index-abc.js")
    expect(isNewerBuild("/assets/index-abc.js", page("index-abc.js"))).toBe(false)
    expect(isNewerBuild("/assets/index-abc.js", page("index-def.js"))).toBe(true)
  })

  it("is nothing to compare for a page that names none", () => {
    expect(isNewerBuild("", page("index-def.js"))).toBe(false)
    expect(isNewerBuild("/assets/index-abc.js", "<html><body>Bad gateway</body></html>")).toBe(false)
  })
})

describe("the notice that refood was updated", () => {
  const running = () => ({ id: "/assets/index-abc.js", reload: vi.fn() })
  const notice = () => screen.queryByRole("region", { name: "refood was updated" })
  const comeBack = async () => {
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"))
    })
    await settle()
  }
  const serving = (html: Effect.Effect<string, ApiUnavailable>, options: Parameters<typeof server>[1] = {}) => {
    const asked = vi.fn()
    const appPage = Effect.suspend(() => {
      asked()
      return html
    })
    return { api: { ...server(seenUpTo(0), options).api, appPage }, asked }
  }

  it("appears on return when a newer build is live, and reloads only when asked", async () => {
    const build = running()
    const { api, asked } = serving(Effect.succeed(page("index-def.js")))
    await open(api, chat, { build })
    await settle()
    expect(asked).not.toHaveBeenCalled()
    await comeBack()
    expect(notice()).not.toBeNull()
    expect(build.reload).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Reload" }))
    expect(build.reload).toHaveBeenCalledOnce()
  })

  it.each([
    ["the build is the same", Effect.succeed(page("index-abc.js"))],
    ["the check fails", Effect.fail(new ApiUnavailable({ cause: "offline" }))]
  ])("stays away when %s", async (_, html) => {
    const { api, asked } = serving(html)
    await open(api, chat, { build: running() })
    await settle()
    await comeBack()
    expect(asked).toHaveBeenCalledOnce()
    expect(notice()).toBeNull()
  })

  it("is not looked for when telling is off", async () => {
    const { api, asked } = serving(Effect.succeed(page("index-def.js")), { tell: false })
    await open(api, chat, { build: running() })
    await settle()
    await comeBack()
    expect(asked).not.toHaveBeenCalled()
    expect(notice()).toBeNull()
  })

  it("waits for a reply to end, which a reload would cut", async () => {
    const { api } = serving(Effect.succeed(page("index-def.js")))
    await open({ ...api, turn: () => Stream.never }, chat, { build: running() })
    await userEvent.type(await screen.findByRole("textbox", { name: "Message to the chef" }), "Hello")
    await userEvent.click(screen.getByRole("button", { name: "Send" }))
    await comeBack()
    expect(notice()).toBeNull()
  })

  it("keeps the unsent message across the reload", async () => {
    const { api } = serving(Effect.succeed(page("index-def.js")))
    await open(api, chat, { build: running() })
    await userEvent.type(await screen.findByRole("textbox", { name: "Message to the chef" }), "half a thought")
    leaveField()
    await comeBack()
    await userEvent.click(screen.getByRole("button", { name: "Reload" }))
    // A reload is a new page over the same browser storage.
    cleanup()
    await open(api, chat, { build: running() })
    const field = await screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })
    expect(field.value).toBe("half a thought")
  })

  it("is a line at the top on a desktop", async () => {
    mediaQueries({ desktop: true })
    const { api } = serving(Effect.succeed(page("index-def.js")))
    renderApp(chat, { api: fakeApi(api), build: running() })
    await screen.findByRole("navigation", { name: "Main sections" })
    await settle()
    await comeBack()
    expect(screen.getByRole("button", { name: "Reload" })).not.toBeNull()
  })
})
