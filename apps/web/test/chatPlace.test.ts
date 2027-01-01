import { ChatThreadId } from "@refood/domain"
import { describe, expect, it } from "vitest"
import { keptPlace, type Place, type Where } from "../src/features/chat/place.ts"

const thread = ChatThreadId.make("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d")
const kept: Place = { thread, top: 400 }

const chat: Where = { pathname: "/chat", thread }
const bare: Where = { pathname: "/chat", thread: undefined }
const recipe: Where = { pathname: "/recipes/3c5e7a9b", thread: undefined }
const suggestion: Where = { pathname: "/chat/suggestions/a/b", thread: undefined }
const cook: Where = { pathname: "/recipes/3c5e7a9b/cook", thread: undefined }
const library: Where = { pathname: "/recipes", thread: undefined }
const profile: Where = { pathname: "/profile", thread: undefined }

/** The place kept after walking through these screens, starting in the chat, scrolled to 400. */
const after = (...screens: readonly Where[]) =>
  screens.reduce<{ readonly kept: Place | undefined; readonly at: Where }>(
    (walk, to) => ({ kept: keptPlace(walk.kept, walk.at, to, () => kept), at: to }),
    { kept: undefined, at: chat }
  ).kept

describe("the place left in a chat", () => {
  it("is there on the way back from a Recipe or a suggestion opened from it", () => {
    expect(after(recipe, chat)).toEqual(kept)
    expect(after(suggestion, chat)).toEqual(kept)
    expect(after(recipe, cook, recipe, chat)).toEqual(kept)
    expect(after(recipe, bare, chat)).toEqual(kept)
  })

  it("is forgotten once the Member goes anywhere else", () => {
    expect(after(profile, chat)).toBeUndefined()
    expect(after(recipe, library, chat)).toBeUndefined()
    expect(after(recipe, profile, bare)).toBeUndefined()
  })

  it("is forgotten when a chat is chosen", () => {
    expect(after(recipe, chat, chat)).toBeUndefined()
  })
})
