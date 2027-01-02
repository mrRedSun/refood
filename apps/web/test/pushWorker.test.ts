import { describe, expect, it } from "vitest"
import { notificationFor, openTapped, showPush, type PushScope, type PushWindow } from "../src/offline/push.ts"

const notice = { title: "The chef answered", body: "Dinner", path: "/chat?thread=1", tag: "chat-1" }

const scopeWith = (windows: readonly Pick<PushWindow, "focused">[] = []) => {
  const done: unknown[] = []
  const scope: PushScope = {
    showNotification: (title, options) => {
      done.push(["show", title, options])
      return Promise.resolve()
    },
    windows: () =>
      Promise.resolve(
        windows.map(({ focused }, index) => ({
          focused,
          focus: () => Promise.resolve(done.push(["focus", index])),
          postMessage: (message) => done.push(["post", index, message])
        }))
      ),
    openWindow: (path) => Promise.resolve(done.push(["open", path]))
  }
  return { scope, done }
}

describe("a message from the server", () => {
  it("shows as one notification, in the server's words", async () => {
    const { scope, done } = scopeWith()
    await showPush(scope, JSON.stringify(notice))
    expect(done).toEqual([
      [
        "show",
        "The chef answered",
        {
          body: "Dinner",
          tag: "chat-1",
          icon: "/icon-192.png",
          badge: "/badge-96.png",
          data: { path: "/chat?thread=1" }
        }
      ]
    ])
  })

  it("still shows something when it cannot be read, as browsers require", () => {
    for (const text of [undefined, "", "not json", "null", "[]", `{"title":1}`]) {
      expect(notificationFor(text), String(text)).toEqual({
        title: "refood",
        options: { icon: "/icon-192.png", badge: "/badge-96.png", data: { path: "/" } }
      })
    }
  })

  it("never leads out of refood", () => {
    for (const path of ["https://evil.example", "//evil.example", "/\\evil.example"]) {
      expect(notificationFor(JSON.stringify({ ...notice, path })).options.data.path).toBe("/")
    }
  })
})

describe("a tapped notification", () => {
  const data = { path: "/chat?thread=1" }
  const message = { type: "refood.open", path: "/chat?thread=1" }

  it("opens the chat in the window already open", async () => {
    const { scope, done } = scopeWith([{ focused: false }])
    await openTapped(scope, data)
    expect(done).toEqual([
      ["post", 0, message],
      ["focus", 0]
    ])
  })

  it("prefers the window in use", async () => {
    const { scope, done } = scopeWith([{ focused: false }, { focused: true }])
    await openTapped(scope, data)
    expect(done[0]).toEqual(["post", 1, message])
  })

  it("opens a new window when there is none", async () => {
    const { scope, done } = scopeWith()
    await openTapped(scope, data)
    expect(done).toEqual([["open", "/chat?thread=1"]])
  })
})
