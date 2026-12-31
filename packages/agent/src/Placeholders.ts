import { ChatCardId, ShortText } from "@refood/domain"
import { Option, Schema } from "effect"
import { randomUUID } from "node:crypto"
import { suggestToolName } from "./Suggestion.ts"

// The placeholder of a Recipe's card, shown from the moment its title is written until the card takes
// its place. It is never stored.

/** A token of JSON: a whole string, a mark of structure, or the quote of a string still open. */
const token = /"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\]:,]|"/gu

const decodeString = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.String))

/** An object or a list still open, and the key of the value being written in it. */
interface Open {
  readonly object: boolean
  key: string | undefined
  awaitsKey: boolean
}

/** The string at `path` in a JSON text that may still be being written, once its closing quote is there. */
export const writtenString = (text: string, path: readonly string[]): Option.Option<string> => {
  const open: Open[] = []
  for (const [part] of text.matchAll(token)) {
    const inner = open.at(-1)
    if (part === "{" || part === "[") {
      open.push({ object: part === "{", key: undefined, awaitsKey: part === "{" })
    } else if (part === "}" || part === "]") {
      open.pop()
    } else if (part === "," || part === ":") {
      if (inner?.object === true) {
        inner.awaitsKey = part === ","
      }
    } else if (part === '"') {
      break
    } else if (inner?.awaitsKey === true) {
      inner.key = Option.getOrUndefined(decodeString(part))
    } else if (open.length === path.length && open.every(({ key, object }, depth) => object && key === path[depth])) {
      return decodeString(part)
    }
  }
  return Option.none()
}

/** Where the arguments of a call that writes a Recipe hold its title. */
const titlePath: ReadonlyMap<string, readonly string[]> = new Map([
  [suggestToolName, ["title"]],
  ["create_recipe", ["content", "title"]]
])

const decodeTitle = Schema.decodeUnknownOption(ShortText)

/** The title of the Recipe a call is writing, once the arguments hold the whole of it. */
export const writtenTitle = (tool: string, text: string): Option.Option<string> =>
  Option.flatMap(Option.fromUndefinedOr(titlePath.get(tool)), (path) =>
    Option.flatMap(writtenString(text, path), decodeTitle)
  )

/**
 * The placeholders of one turn. A call that writes a Recipe claims one, and its card takes the same
 * id. A placeholder whose call showed no card, being refused or broken off, is left for the call that
 * writes it again in a later attempt.
 */
export const makePlaceholders = () => {
  /** Every placeholder without a card, by id, with the title it shows. */
  const open = new Map<ChatCardId, string>()
  const claimed = new Map<string, ChatCardId>()
  /** Those left over from earlier attempts, oldest first. */
  let left: ChatCardId[] = []

  /** A left over placeholder for this title: the one that showed it, else the oldest. */
  const takeOver = (title: string | undefined): ChatCardId | undefined => {
    const id = left.find((candidate) => open.get(candidate) === title) ?? left[0]
    left = left.filter((candidate) => candidate !== id)
    return id
  }

  return {
    /** A model call starts: what has no card yet may be taken over by it. */
    begin: () => {
      claimed.clear()
      left = [...open.keys()]
    },
    write: (callId: string, title: string): ChatCardId => {
      const id = takeOver(title) ?? ChatCardId.make(randomUUID())
      claimed.set(callId, id)
      open.set(id, title)
      return id
    },
    /** The id the card of this call takes, when a placeholder waits for it. */
    fill: (callId: string): Option.Option<ChatCardId> => {
      // A call whose arguments did not stream still takes over what an earlier attempt left.
      const id = claimed.get(callId) ?? takeOver(undefined)
      if (id !== undefined) {
        open.delete(id)
      }
      return Option.fromUndefinedOr(id)
    }
  }
}
