import { Option } from "effect"
import { toolKind, type ToolKind } from "./tools.ts"
import type { AgentTurn } from "./model/turn.ts"

/** How long one line stays. */
export const lineMs = 4_000
/** How long after the last text or card the chef counts as quiet again. */
export const quietMs = 1_500
/** From when the wait is counted beside the line. */
export const countedAfterMs = 20_000

export type ThinkingLine =
  /** One of the dictionary's idle lines. */
  { readonly _tag: "Musing"; readonly index: number } | { readonly _tag: "Tool"; readonly kind: ToolKind }

export type Thinking =
  | { readonly _tag: "Away" }
  | { readonly _tag: "AtWork"; readonly line: ThinkingLine; readonly seconds: Option.Option<number> }

/** A small seeded generator (mulberry32), so an order can be repeated from its seed. */
const random = (seed: number) => {
  let state = seed >>> 0
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), state | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** `0 … count - 1`, each once, in the seed's order. */
export const shuffled = (count: number, seed: number): readonly number[] => {
  const next = random(seed)
  return Array.from({ length: count }, (_, index) => ({ index, rank: next() }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ index }) => index)
}

/** The idle line to show after `waited`, and from when the wait is counted beside it. */
export const musing = (seed: number, waited: number, lines: number) => ({
  index: shuffled(lines, seed)[Math.floor(waited / lineMs) % lines] ?? 0,
  seconds: waited < countedAfterMs ? Option.none<number>() : Option.some(Math.floor(waited / 1_000))
})

/**
 * What to show of the chef's work at `now`: nothing once the reply is over, while something is
 * arriving, or while a placeholder shows that a Recipe is being written; else the running tool when one is known, otherwise the next idle line.
 */
export const thinkingOf = (turn: AgentTurn, now: number, lines: number): Thinking => {
  if (turn.status._tag !== "Streaming" || turn.writing.length > 0) return { _tag: "Away" }
  const { sentAt, arrivedAt, seed } = turn.status
  if (Option.isSome(arrivedAt) && now - arrivedAt.value < quietMs) return { _tag: "Away" }
  const waited = Math.max(0, now - sentAt)
  const running = turn.tools.findLast((run) => Option.isNone(run.outcome))
  const { index, seconds } = musing(seed, waited, lines)
  return {
    _tag: "AtWork",
    line: running === undefined ? { _tag: "Musing", index } : { _tag: "Tool", kind: toolKind(running.tool) },
    seconds
  }
}
