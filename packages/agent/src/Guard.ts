import { normalizeEvidence } from "@refood/domain"

// What code checks before a KitchenNote is written, since a note shapes every later turn for the
// whole Household (docs/ARCHITECTURE.md, "packages/agent").

const tidy = (text: string): string =>
  normalizeEvidence(text.replace(/\n+/gu, " ; "))
    .replace(/[’ʼ`]/gu, "'")
    .replace(/^["«“'\s]+|["»”'.!…;\s]+$/gu, "")

const negators = /(?<![\p{L}'])(?:not|no|never|don't|dont|doesn't|without|stop|не|ні|ніколи|без|крім)(?![\p{L}'])/u

const isWordCharacter = (character: string | undefined): boolean =>
  character !== undefined && /[\p{L}\p{N}']/u.test(character)

/** Where a sentence ends: not at the point of a decimal. */
const sentenceEnd = /[!?…;]|\.(?!\p{N})/gu

const statedAt = (message: string, note: string, from: number): boolean => {
  const end = from + note.length
  if (isWordCharacter(message[from - 1])) {
    return false
  }
  // The note runs to the end of its clause, so a condition can't be cut off the end of it.
  const after = message.slice(end).trimStart()
  if (after !== "" && !/^[.,!…;]/u.test(after)) {
    return false
  }
  // A question states nothing.
  const rest = message.slice(end)
  const nextEnd = rest.search(sentenceEnd)
  if (nextEnd !== -1 && rest[nextEnd] === "?") {
    return false
  }
  // And no negation before it in the same sentence is cut off, which would turn it around.
  const before = message.slice(0, from)
  const ends = [...before.matchAll(sentenceEnd)]
  const start = ends.at(-1)?.index ?? -1
  const lead = before.slice(Math.max(start + 1, before.lastIndexOf(":") + 1))
  return !negators.test(lead)
}

/**
 * Whether the Member's own message states this note: the note is the Member's words, whole, to the
 * end of a clause, not asked as a question and not cut out of a negation. It refuses some honest
 * paraphrases, which is the safe side: the model is told to copy the Member's words.
 */
export const statesNote = (memberMessage: string, noteText: string): boolean => {
  const message = tidy(memberMessage)
  const note = tidy(noteText)
  if (note.split(" ").length < 2) {
    return false
  }
  for (let from = message.indexOf(note); from !== -1; from = message.indexOf(note, from + 1)) {
    if (statedAt(message, note, from)) {
      return true
    }
  }
  return false
}
