import { householdTimeZone } from "@refood/domain"
import { DateTime, Option } from "effect"

// Silpo finds nothing for a delivery slot that has passed, and a cart keeps its old slot. Searches
// then ask about the next possible delivery instead. The cart's own slot is never changed (ADR 0004).

/** A delivery slot as Silpo writes it: two instants with an offset. */
export interface Slot {
  readonly start: string
  readonly end: string
}

export interface SearchSlot extends Slot {
  /** True when the cart's slot has started or passed, so these are not its own times. */
  readonly moved: boolean
}

const withOffset = /(?:Z|[+-]\d{2}:?\d{2})$/

/** A text without an offset names no instant, so it is unreadable too. */
const instantOf = (text: string): Option.Option<DateTime.Utc> =>
  withOffset.test(text) ? Option.map(DateTime.make(text), DateTime.toUtc) : Option.none()

const written = (instant: DateTime.Zoned): string => DateTime.formatIsoOffset(instant).replace(".000", "")

const dayNumber = (instant: DateTime.Zoned): number => Date.parse(DateTime.formatIsoDate(instant)) / 86_400_000

/**
 * The slot to search with at `now`: the cart's own while it is ahead, otherwise the same Kyiv time
 * of day on the first day that is still ahead. A slot that cannot be read is passed on as it is.
 */
export const searchSlot = (slot: Slot, now: DateTime.Utc): SearchSlot => {
  const own = { ...slot, moved: false }
  const parsed = Option.all({ start: instantOf(slot.start), end: instantOf(slot.end) })
  if (Option.isNone(parsed) || DateTime.isGreaterThan(parsed.value.start, now)) return own
  const { start, end } = parsed.value
  const zoned = DateTime.setZoneNamedUnsafe(start, householdTimeZone)
  const days = dayNumber(DateTime.setZoneNamedUnsafe(now, householdTimeZone)) - dayNumber(zoned)
  const sameDay = DateTime.add(zoned, { days })
  const next = DateTime.isGreaterThan(sameDay, now) ? sameDay : DateTime.add(zoned, { days: days + 1 })
  const length = DateTime.toEpochMillis(end) - DateTime.toEpochMillis(start)
  return { start: written(next), end: written(DateTime.add(next, { milliseconds: length })), moved: true }
}
