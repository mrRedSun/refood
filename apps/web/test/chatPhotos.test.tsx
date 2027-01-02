// @vitest-environment happy-dom
import { AgentEvent, ChatPhotoId } from "@refood/domain"
import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Schema, Stream } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { fakeBrowserImaging } from "./imaging.ts"
import { thread } from "./planFixtures.ts"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()
afterEach(() => {
  vi.unstubAllGlobals()
})

const photoId = (last: number) => ChatPhotoId.make(`00000000-0000-4000-8000-00000000000${String(last)}`)
const done = Schema.decodeUnknownSync(AgentEvent)({ _tag: "Done" })

/** Opens a chat over an api that records what is uploaded and sent. */
const chat = (overrides: Partial<WebApiShape> = {}) => {
  fakeBrowserImaging()
  const uploaded: Uint8Array[] = []
  const turn = vi.fn<WebApiShape["turn"]>(() => Stream.make(done))
  const uploadPhoto: WebApiShape["uploadPhoto"] = (bytes) =>
    Effect.sync(() => {
      uploaded.push(bytes)
      return photoId(uploaded.length)
    })
  renderApp(`/chat?thread=${thread.id}`, {
    api: fakeApi({ threads: Effect.succeed([thread]), turn, uploadPhoto, ...overrides })
  })
  return { uploaded, turn, user: userEvent.setup() }
}

const field = () => screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message to the chef" })
const sendButton = () => screen.getByRole("button", { name: "Send" })
const library = (): HTMLInputElement => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][multiple]')
  if (input === null) throw new Error("No photo field")
  return input
}
const files = (count: number) =>
  Array.from({ length: count }, (_, index) => new File(["x"], `${String(index)}.jpg`, { type: "image/jpeg" }))

const add = async (user: ReturnType<typeof userEvent.setup>, count: number) => {
  await field()
  await user.upload(library(), files(count))
}

const preview = (position: number, of: number) =>
  screen.findByRole("img", { name: `Photo ${String(position)} of ${String(of)}` })

describe("the + menu", () => {
  it("offers the camera, photos and a link, and moves with the arrows", async () => {
    const { user } = chat()
    const button = await screen.findByRole("button", { name: "Add to the message" })
    await user.click(button)
    const menu = screen.getByRole("menu", { name: "Add to the message" })
    const names = within(menu)
      .getAllByRole("menuitem")
      .map((item) => item.textContent)
    expect(names).toEqual(["Camera", "Photos", "Recipe from a link"])
    expect(document.activeElement?.textContent).toBe("Camera")
    await user.keyboard("{ArrowUp}")
    expect(document.activeElement?.textContent).toBe("Recipe from a link")
    await user.keyboard("{Escape}")
    await waitFor(() => {
      expect(screen.queryByRole("menu")).toBeNull()
    })
    expect(document.activeElement).toBe(button)

    await user.click(button)
    await user.click(screen.getByRole("menuitem", { name: "Recipe from a link" }))
    const sheet = await screen.findByRole("dialog", { name: "Recipe from a link" })
    expect(sheet.querySelector('input[type="file"]')).toBeNull()
  })

  it("has no camera on a device without touch", async () => {
    mediaQueries({ desktop: true })
    const { user } = chat()
    await user.click(await screen.findByRole("button", { name: "Add to the message" }))
    expect(screen.queryByRole("menuitem", { name: "Camera" })).toBeNull()
    expect(document.querySelector("input[capture]")).toBeNull()
  })
})

describe("photos in a message", () => {
  it("are previewed, removed, and sent without words", async () => {
    const { user, uploaded, turn } = chat()
    await add(user, 2)
    await preview(2, 2)
    await user.click(screen.getByRole("button", { name: "Remove photo 1" }))
    await preview(1, 1)
    await user.click(sendButton())
    await waitFor(() => {
      expect(turn).toHaveBeenCalledWith(thread.id, "", [photoId(1)], "en", expect.any(String))
    })
    expect(uploaded).toHaveLength(1)
    expect(screen.queryByRole("button", { name: /Remove photo/u })).toBeNull()

    await user.click(screen.getByRole("button", { name: "Photo 1 of 1" }))
    const viewer = await screen.findByRole("dialog", { name: "Photos" })
    await user.click(within(viewer).getByRole("button", { name: "Close" }))
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
  })

  it("stop at four", async () => {
    const { user } = chat()
    await add(user, 5)
    await preview(4, 4)
    expect(screen.getByText("A message takes up to 4 photos.")).toBeDefined()
    expect(screen.getAllByRole("button", { name: /Remove photo/u })).toHaveLength(4)
  })

  it("are pasted into the field", async () => {
    chat()
    fireEvent.paste(await field(), { clipboardData: { files: files(1) } })
    await preview(1, 1)
  })

  it("stay in the draft with the words when they cannot be uploaded", async () => {
    const { user, turn } = chat({ uploadPhoto: () => Effect.fail(new ApiUnavailable({ cause: "offline" })) })
    await user.type(await field(), "What is this?")
    await add(user, 1)
    await preview(1, 1)
    await user.click(sendButton())
    expect(await screen.findByText(/Couldn't reach refood, so nothing was sent/u)).toBeDefined()
    expect((await field()).value).toBe("What is this?")
    expect(screen.getByRole("button", { name: "Remove photo 1" })).toBeDefined()
    expect(turn).not.toHaveBeenCalled()
  })

  it("say so when a file is no photo", async () => {
    const { user } = chat()
    fakeBrowserImaging(() => Promise.reject(new Error("no")))
    await add(user, 1)
    expect(await screen.findByText("That file couldn't be opened as a photo.")).toBeDefined()
    expect(screen.queryByRole("button", { name: /Remove photo/u })).toBeNull()
  })
})

describe("deleting a chat", () => {
  it("asks first, then deletes it and leaves it", async () => {
    const removeThread = vi.fn<WebApiShape["removeThread"]>(() => Effect.void)
    const { user } = chat({ removeThread })
    await user.click(await screen.findByRole("button", { name: "Chats" }))
    await user.click(await screen.findByRole("button", { name: /^Delete "/u }))
    const asked = await screen.findByRole("dialog", { name: "Delete this chat?" })
    expect(removeThread).not.toHaveBeenCalled()
    await user.click(within(asked).getByRole("button", { name: "Delete" }))
    await waitFor(() => {
      expect(removeThread).toHaveBeenCalledWith(thread.id)
    })
  })
})
