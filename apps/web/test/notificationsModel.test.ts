import { ChatThreadId, MemberId } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { isAppPath, notificationsOf, nothingRemembered } from "../src/features/notifications/model/notifications.ts"
import { nothing, watchChat, type ChatAtHand } from "../src/features/notifications/model/watch.ts"

const a = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5e01")
const b = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5e02")

/** Goes through the moments in order; answers the chats seen to their end, and whether one was left. */
const through = (...moments: readonly ChatAtHand[]) => {
  let watch = nothing
  let left = false
  const seen: ChatThreadId[] = []
  for (const moment of moments) {
    const next = watchChat(watch, moment)
    watch = next.watch
    left = left || next.left
    if (next.seen !== undefined) seen.push(next.seen)
  }
  return { seen, left }
}
const at = (threadId: ChatThreadId | undefined, answer: ChatAtHand["answer"], looking = true): ChatAtHand => ({
  threadId,
  answer,
  looking
})

describe("which answers the Member saw end", () => {
  it("counts an answer that ended on screen, once", () => {
    expect(through(at(a, "running"), at(a, "over"), at(a, "over"))).toEqual({ seen: [a], left: false })
  })

  it("does not count one that ended on a hidden page, until the Member is back", () => {
    const hidden = [at(a, "running"), at(a, "running", false), at(a, "over", false)]
    expect(through(...hidden)).toEqual({ seen: [], left: true })
    expect(through(...hidden, at(a, "over"))).toEqual({ seen: [a], left: true })
  })

  it("counts one that the Member came back to before its end", () => {
    expect(through(at(a, "running"), at(a, "running", false), at(a, "running"), at(a, "over"))).toEqual({
      seen: [a],
      left: true
    })
  })

  it("does not take a lost connection for an end", () => {
    expect(through(at(a, "running"), at(a, "unknown"))).toEqual({ seen: [], left: false })
    expect(through(at(a, "running"), at(a, "unknown"), at(a, "over"))).toEqual({ seen: [a], left: false })
  })

  it("does not count an answer in a chat that was left for another", () => {
    expect(through(at(a, "running"), at(b, "unknown"), at(b, "over"))).toEqual({ seen: [], left: true })
    expect(through(at(a, "running"), at(b, "running"), at(b, "over"))).toEqual({ seen: [b], left: true })
  })

  it("says nothing of a chat opened with its answers already there", () => {
    expect(through(at(undefined, "over"), at(a, "unknown"), at(a, "over"))).toEqual({ seen: [], left: false })
  })
})

describe("where notifications stand in this browser", () => {
  const member = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5f01")
  const another = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d5f02")
  type Facts = Parameters<typeof notificationsOf>[0]
  const facts: Facts = {
    availability: Option.some({ _tag: "On", publicKey: "key" }),
    support: "supported",
    permission: "granted",
    remembered: { onFor: member, offered: true },
    member,
    turning: Option.none()
  }
  const stand = (over: Partial<Facts>) => notificationsOf({ ...facts, ...over })

  it("is on for the Member who turned it on, and for nobody else", () => {
    expect(stand({})).toEqual({ _tag: "On", publicKey: "key" })
    expect(stand({ remembered: { onFor: another, offered: true } })._tag).toBe("Off")
    expect(stand({ remembered: nothingRemembered })._tag).toBe("Off")
  })

  it("is hidden without a key on the server, before the server answers, and in a browser without it", () => {
    expect(stand({ availability: Option.some({ _tag: "Off" }) })._tag).toBe("Hidden")
    expect(stand({ availability: Option.none() })._tag).toBe("Hidden")
    expect(stand({ support: "unsupported" })._tag).toBe("Hidden")
  })

  it("says what stands in the way", () => {
    expect(stand({ permission: "denied" })._tag).toBe("Blocked")
    expect(stand({ support: "needsHomeScreen", permission: "default" })._tag).toBe("NeedsHomeScreen")
    // The permission was taken back to "ask" in the browser's settings.
    expect(stand({ permission: "default" })._tag).toBe("Off")
  })

  it("shows the switch where it is going", () => {
    expect(stand({ turning: Option.some(false) })).toEqual({ _tag: "Turning", to: false })
  })
})

it("opens pages of refood only", () => {
  expect(isAppPath("/chat?thread=1")).toBe(true)
  for (const path of ["//evil.example", "/\\evil.example", "https://evil.example", "chat", "", undefined, 3]) {
    expect(isAppPath(path), String(path)).toBe(false)
  }
})
