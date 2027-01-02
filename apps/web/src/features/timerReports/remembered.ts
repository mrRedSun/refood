// What this device remembers of the timers it told the server of, so that a page opened later can
// take back what an earlier one said. Signing out forgets it.
import type { MemberId } from "@refood/domain"
import { Option, Schema } from "effect"

const Stored = Schema.Struct({
  /** The number of the last report. */
  revision: Schema.Int,
  /** The places whose timers the server may still hold, each with when the last of them ends. */
  held: Schema.Record(Schema.String, Schema.Finite)
})
type Stored = typeof Stored.Type

const Text = Schema.fromJsonString(Stored)
const decode = Schema.decodeUnknownOption(Text)
const encode = Schema.encodeSync(Text)

export interface ReportMemory {
  /** A number above that of every report before, also one from an earlier visit or another tab. */
  readonly nextRevision: (now: number) => number
  /** Whether the server may still hold a timer of this place that ends after `since`. */
  readonly holds: (source: string, since: number) => boolean
  /** Notes when the last timer of a place ends, or that it has none any more. */
  readonly hold: (source: string, until: number | undefined) => void
}

export const reportMemory = (member: MemberId): ReportMemory => {
  const key = `refood.timers.${member}`
  // A browser that refuses storage remembers for as long as the page lives.
  let known: Stored = { revision: 0, held: {} }
  const read = (): Stored => {
    try {
      return Option.getOrElse(Option.flatMap(Option.fromNullOr(window.localStorage.getItem(key)), decode), () => known)
    } catch {
      return known
    }
  }
  const write = (next: Stored) => {
    known = next
    try {
      window.localStorage.setItem(key, encode(next))
    } catch {
      // Refused: see above.
    }
  }
  return {
    nextRevision: (now) => {
      const stored = read()
      const revision = Math.max(stored.revision + 1, now)
      write({ ...stored, revision })
      return revision
    },
    holds: (source, since) => (read().held[source] ?? 0) > since,
    hold: (source, until) => {
      const stored = read()
      const others = Object.entries(stored.held).filter(([other]) => other !== source)
      write({ ...stored, held: Object.fromEntries(until === undefined ? others : [...others, [source, until]]) })
    }
  }
}
