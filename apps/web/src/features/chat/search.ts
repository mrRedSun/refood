import { ChatThreadId } from "@refood/domain"
import { Option, Schema } from "effect"

/** The open thread is part of the URL, so Back and shared links land on it. */
export interface ChatSearch {
  readonly thread?: ChatThreadId
}

const decodeThread = Schema.decodeUnknownOption(ChatThreadId)

export const chatSearch = (search: Readonly<Record<string, unknown>>): ChatSearch =>
  Option.match(decodeThread(search["thread"]), { onNone: () => ({}), onSome: (thread) => ({ thread }) })
