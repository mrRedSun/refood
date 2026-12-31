import { normalizeEvidence } from "@refood/domain"

// What code checks before a KitchenNote is written, since a note shapes every later turn for the
// whole Household (docs/ARCHITECTURE.md, "packages/agent").

const tidy = (text: string): string =>
  normalizeEvidence(text.replace(/\n+/gu, " ; "))
    .replace(/[’ʼ`]/gu, "'")
    .replace(/^["«“'\s]+|["»”'.!…;\s]+$/gu, "")

/** Where a sentence ends: not at the point of a decimal. */
const sentenceEnd = /[!?…;]|\.(?!\p{N})/gu

// The only words a note may leave out of its sentence. None of them can change what the rest says,
// so a note can never drop a negation, a condition, an exception or a "tell me whether".
const filler = "(?:please|also|and|so|oh|ok|hi|hello|thanks|thank you|будь ласка|а ще|ще|також|і|а|привіт|дякую)"
const request =
  "(?:remember|note|keep in mind|don't forget|запам'ятай(?:те)?|пам'ятай(?:те)?|не забудь(?:те)?|врахуй(?:те)?|май(?:те)? на увазі|занотуй(?:те)?|запиши(?:іть)?)"

/** Before the note: greetings, and "remember that" or "запам'ятай, що". */
const lead = new RegExp(
  `^(?:${filler}[ ,]+)*(?:${request}(?:[ ,]+(?:please|будь ласка))?(?:[ ,]+(?:that|що))?[ ,:—–-]+)?$`,
  "u"
)

/** After the note: ", please remember that" or ", запам'ятай це". */
const tail = new RegExp(`^(?:[ ,—–-]+(?:${filler}|${request}(?: (?:that|this|it|це))?))*$`, "u")

/**
 * Whether the Member's own message states this note: the note is one or more whole sentences of the
 * message, give or take the words above, and none of them is a question. It refuses honest
 * paraphrases and parts of sentences, which is the safe side: the model is told to copy the
 * Member's words.
 */
export const statesNote = (memberMessage: string, noteText: string): boolean => {
  const message = tidy(memberMessage)
  const note = tidy(noteText)
  if (note.split(" ").length < 2) {
    return false
  }
  const ends = [...message.matchAll(sentenceEnd)].map((match) => match.index)
  for (let from = message.indexOf(note); from !== -1; from = message.indexOf(note, from + 1)) {
    const to = from + note.length
    const start = (ends.findLast((end) => end < from) ?? -1) + 1
    const stop = ends.find((end) => end >= to) ?? message.length
    const asked = ends.some((end) => end >= from && end <= stop && message[end] === "?")
    if (!asked && lead.test(message.slice(start, from).trimStart()) && tail.test(message.slice(to, stop).trimEnd())) {
      return true
    }
  }
  return false
}
