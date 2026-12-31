// @vitest-environment happy-dom
import { AvatarId, type MemberPicture } from "@refood/domain"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Stream } from "effect"
import { HttpBody, HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PictureRefused } from "../src/api/avatarApi.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { centredCrop, clampCrop, maxZoom, panCrop, sourceSquare, zoomCrop } from "../src/profile/picture/crop.ts"
import { closedEditor, editorReducer } from "../src/profile/picture/editor.ts"
import { isHeic } from "../src/profile/picture/photo.ts"
import { wholeBodies } from "../src/api/wholeBodies.ts"
import { marta } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { mediaQueries, setupViewTests } from "./setup.ts"

setupViewTests()

const size = { width: 400, height: 200 }
const avatarId = AvatarId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2f01")
const mine: MemberPicture = { memberId: marta.id, avatarId }

describe("the crop", () => {
  it("starts as the largest square around the middle", () => {
    expect(sourceSquare(size, centredCrop(size))).toEqual({ x: 100, y: 0, edge: 200 })
  })

  it("never leaves the photo, however far it is dragged or zoomed", () => {
    for (const [dx, dy, zoom] of [
      [99, 99, 1],
      [-99, -99, 2],
      [0.3, -0.2, 50],
      [0, 0, 0]
    ] as const) {
      const crop = zoomCrop(size, panCrop(size, centredCrop(size), dx, dy), zoom)
      const { x, y, edge } = sourceSquare(size, crop)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x + edge).toBeLessThanOrEqual(size.width)
      expect(y + edge).toBeLessThanOrEqual(size.height)
    }
    expect(clampCrop(size, { x: 0, y: 0, zoom: 99 }).zoom).toBe(maxZoom)
  })

  it("moves the photo with the drag, and zooms about the point under the pointer", () => {
    expect(panCrop(size, centredCrop(size), 0.25, 0).x).toBe(150)
    const corner = zoomCrop(size, centredCrop(size), 2, { x: 0, y: 0 })
    expect(sourceSquare(size, corner)).toEqual({ x: 100, y: 0, edge: 100 })
  })
})

describe("the picture sheet's states", () => {
  it("drops an answer that arrives after it was closed", () => {
    const photo = { source: new Image(), size }
    expect(editorReducer(closedEditor, { _tag: "Read", photo })).toBe(closedEditor)
    expect(editorReducer(closedEditor, { _tag: "SaveFailed", reason: "failed" })).toBe(closedEditor)
  })

  it("holds the photo still while it is saved", () => {
    const opening = editorReducer(editorReducer(closedEditor, { _tag: "Opened" }), { _tag: "Picked" })
    const cropping = editorReducer(opening, { _tag: "Read", photo: { source: new Image(), size } })
    const saving = editorReducer(cropping, { _tag: "Saving" })
    expect(editorReducer(saving, { _tag: "Cropped", crop: (crop) => ({ ...crop, zoom: 3 }) })).toBe(saving)
  })

  it("knows an HEIC file by its type or its name", () => {
    expect(isHeic({ name: "IMG_1.HEIC", type: "" })).toBe(true)
    expect(isHeic({ name: "a", type: "image/heif" })).toBe(true)
    expect(isHeic({ name: "a.jpg", type: "image/jpeg" })).toBe(false)
  })
})

/** The test DOM decodes no images and draws nothing, so both are stood in for. */
const fakeBrowserImaging = (decode: () => Promise<void> = () => Promise.resolve()) => {
  vi.stubGlobal(
    "Image",
    class {
      src = ""
      naturalWidth = 400
      naturalHeight = 300
      decode = decode
    }
  )
  URL.createObjectURL = () => "blob:photo"
  URL.revokeObjectURL = () => undefined
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null)
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((done) => {
    done(new Blob(["jpeg bytes"], { type: "image/jpeg" }))
  })
}

const chooser = (): HTMLInputElement => {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input[type="file"]:not([capture])')
  if (input === null) throw new Error("No file input in the sheet")
  return input
}

const choose = (name = "me.png", type = "image/png") => userEvent.upload(chooser(), new File(["x"], name, { type }))

const openSheet = async (label: string) => {
  await userEvent.click(await screen.findByRole("button", { name: label }))
  return screen.findByRole("dialog", { name: "Profile picture" })
}

const avatars = () => [...document.querySelectorAll('img[src^="/media/avatars/"]')]

describe("changing the picture on Profile", () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it("shows initials until a picture is saved, then the picture without a reload", async () => {
    fakeBrowserImaging()
    const sent: Uint8Array[] = []
    renderApp("/profile", {
      api: fakeApi({
        uploadPicture: (bytes) =>
          Effect.sync(() => {
            sent.push(bytes)
            return mine
          })
      })
    })
    await openSheet("Add a profile picture")
    expect(avatars()).toHaveLength(0)
    expect(screen.queryByRole("button", { name: "Remove picture" })).toBeNull()
    await choose()
    await screen.findByRole("application", { name: /Position your picture/u })
    await userEvent.click(screen.getByRole("button", { name: "Save" }))
    await screen.findByText("Profile picture updated")
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull()
    })
    expect(new TextDecoder().decode(sent[0])).toBe("jpeg bytes")
    // Profile and the Household's member list.
    expect(avatars().map((image) => image.getAttribute("src"))).toEqual([
      `/media/avatars/${avatarId}`,
      `/media/avatars/${avatarId}`
    ])
  })

  it("removes a picture and goes back to initials", async () => {
    renderApp("/profile", {
      api: fakeApi({ pictures: Effect.succeed([mine]), removePicture: Effect.void })
    })
    await openSheet("Change profile picture")
    await userEvent.click(screen.getByRole("button", { name: "Remove picture" }))
    await screen.findByText("Profile picture removed")
    await waitFor(() => {
      expect(avatars()).toHaveLength(0)
    })
  })

  it("keeps the picture and says so when removing fails", async () => {
    renderApp("/profile", {
      api: fakeApi({
        pictures: Effect.succeed([mine]),
        removePicture: Effect.fail(new ApiUnavailable({ cause: "down" }))
      })
    })
    await openSheet("Change profile picture")
    await userEvent.click(screen.getByRole("button", { name: "Remove picture" }))
    await screen.findByText("Couldn't remove the picture. Try again.")
    expect(avatars().length).toBeGreaterThan(0)
  })

  it.each([
    [
      "the file is refused",
      new PictureRefused({ reason: "unsupported" }),
      "This photo couldn't be used. Choose another."
    ],
    ["it is too large", new PictureRefused({ reason: "tooLarge" }), "This photo is too large. Choose a smaller one."],
    ["the api is down", new ApiUnavailable({ cause: "down" }), "Couldn't save the picture. Try again."]
  ])("keeps the crop and explains when %s", async (_name, failure, message) => {
    fakeBrowserImaging()
    renderApp("/profile", { api: fakeApi({ uploadPicture: () => Effect.fail(failure) }) })
    await openSheet("Add a profile picture")
    await choose()
    await userEvent.click(await screen.findByRole("button", { name: "Save" }))
    await screen.findByText(message)
    expect(screen.getByRole("application")).toBeDefined()
  })

  it.each([
    ["a photo.heic", "image/heic", "This browser can't open HEIC photos. Choose a JPEG or PNG."],
    ["notes.png", "image/png", "This file couldn't be opened as a photo. Choose a JPEG, PNG or WebP."]
  ])("explains when the browser cannot open %s", async (name, type, message) => {
    fakeBrowserImaging(() => Promise.reject(new Error("undecodable")))
    renderApp("/profile")
    await openSheet("Add a profile picture")
    await choose(name, type)
    await screen.findByText(message)
  })

  it("does not try to save while offline", async () => {
    fakeBrowserImaging()
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    renderApp("/profile")
    await openSheet("Add a profile picture")
    await choose()
    const save = await screen.findByRole("button", { name: "Save" })
    expect(save.getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(save)
    expect(screen.getByText("You're offline. Connect to save changes.")).toBeDefined()
    expect(screen.queryByText("Couldn't save the picture. Try again.")).toBeNull()
  })

  it("falls back to initials when a picture cannot be loaded", async () => {
    renderApp("/profile", { api: fakeApi({ pictures: Effect.succeed([mine]) }) })
    await screen.findByRole("button", { name: "Change profile picture" })
    for (const image of avatars()) fireEvent.error(image)
    expect(avatars()).toHaveLength(0)
  })

  it("takes a dropped file in the desktop's dialog", async () => {
    mediaQueries({ desktop: true })
    fakeBrowserImaging()
    renderApp("/profile")
    const dialog = await openSheet("Add a profile picture")
    expect(dialog.dataset["presentation"]).toBe("dialog")
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeDefined()
    fireEvent.drop(screen.getByText("Or drop a photo here"), {
      dataTransfer: { files: [new File(["x"], "me.png", { type: "image/png" })] }
    })
    expect(await screen.findByRole("application")).toBeDefined()
    expect(screen.getByRole("slider")).toBeDefined()
  })
})

describe("uploading", () => {
  const bytes = (text: string) => new TextEncoder().encode(text)

  it.each([
    ["a streamed body whole, which plain HTTP can carry", HttpBody.stream(Stream.make(bytes("jpeg")))],
    ["several chunks joined in order", HttpBody.stream(Stream.make(bytes("j"), bytes(""), bytes("pe"), bytes("g")))],
    ["a body already whole as it is", HttpBody.uint8Array(bytes("jpeg"))]
  ])("sends %s", async (_name, body) => {
    const sent: HttpClientRequest.HttpClientRequest[] = []
    const client = wholeBodies(
      HttpClient.make((request) =>
        Effect.sync(() => {
          sent.push(request)
          return HttpClientResponse.fromWeb(request, new Response())
        })
      )
    )
    await Effect.runPromise(client.put("/api/avatar", { body }))
    const given = sent[0]?.body
    expect(given?._tag).toBe("Uint8Array")
    expect(given?._tag === "Uint8Array" ? new TextDecoder().decode(given.body) : "").toBe("jpeg")
  })
})
