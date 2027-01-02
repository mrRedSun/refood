// Whether the Member saw the end of the chef's answer, for the server to know that no notification has
// to say so. Only the page can tell: a hidden page may hold its stream open for a while.
import type { ChatThreadId } from "@refood/domain"

/** The chat as the page has it at one moment. */
export interface ChatAtHand {
  readonly threadId: ChatThreadId | undefined
  /** `unknown` while what was said is being read, and after the connection was cut in an answer. */
  readonly answer: "running" | "over" | "unknown"
  /** The page is visible and shows this chat. */
  readonly looking: boolean
}

/** An answer the page knows of and has not yet shown to its end. */
export type Watch =
  { readonly _tag: "Nothing" } | { readonly _tag: "Waiting"; readonly threadId: ChatThreadId; readonly left: boolean }

export const nothing: Watch = { _tag: "Nothing" }

export interface Watched {
  readonly watch: Watch
  /** The chat whose answer the Member has just seen end. */
  readonly seen: ChatThreadId | undefined
  /** The Member left while an answer was being written. */
  readonly left: boolean
}

export const watchChat = (before: Watch, { threadId, answer, looking }: ChatAtHand): Watched => {
  const same = before._tag === "Waiting" && before.threadId === threadId
  // Another chat was opened over an answer still awaited.
  const gone = before._tag === "Waiting" && !same
  const left = gone || (same && before.left)
  if (threadId === undefined) return { watch: nothing, seen: undefined, left }
  switch (answer) {
    case "running":
      return {
        watch: { _tag: "Waiting", threadId, left: (same && before.left) || !looking },
        seen: undefined,
        left: left || !looking
      }
    case "unknown":
      return same
        ? { watch: { ...before, left: before.left || !looking }, seen: undefined, left: left || !looking }
        : { watch: nothing, seen: undefined, left }
    case "over":
      if (!same) return { watch: nothing, seen: undefined, left }
      return looking
        ? { watch: nothing, seen: threadId, left }
        : { watch: { ...before, left: true }, seen: undefined, left: true }
  }
}
