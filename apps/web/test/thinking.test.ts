import { AgentEvent } from "@refood/domain"
import { Option, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { countedAfterMs, lineMs, quietMs, shuffled, thinkingOf } from "../src/features/chat/thinking.ts"
import { onePerKind } from "../src/features/chat/tools.ts"
import {
  conversationReducer,
  type AgentTurn,
  type Conversation,
  type ToolOutcome
} from "../src/features/chat/model/turn.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"

const event = Schema.decodeUnknownSync(AgentEvent)
const sent = conversationReducer([], { _tag: "Sent", key: 0, text: "Plan dinner", photos: [], at: 1_000, seed: 7 })
const after = (...events: readonly (readonly [number, unknown])[]): AgentTurn => {
  const state = events.reduce<Conversation>(
    (current, [at, next]) => conversationReducer(current, { _tag: "Event", key: 1, event: event(next), at }),
    sent
  )
  const entry = state[1]
  if (entry?._tag !== "Agent") throw new Error("no reply")
  return entry.turn
}

const lines = en.chat.thinking.lines.length
const at = (turn: AgentTurn, now: number) => thinkingOf(turn, now, lines)
const musing = (now: number) => {
  const thinking = at(after(), now)
  if (thinking._tag !== "AtWork" || thinking.line._tag !== "Musing") throw new Error("not musing")
  return thinking.line.index
}

const text = { _tag: "TextDelta", text: "Borshch." }
const started = { _tag: "ToolStarted", callId: "a", tool: "search_recipes" }
const finished = { _tag: "ToolFinished", callId: "a", tool: "search_recipes", outcome: "succeeded" }

describe("thinkingOf", () => {
  it("is at work the moment the message is sent", () => {
    expect(at(after(), 1_000)._tag).toBe("AtWork")
  })

  it("changes the line every few seconds without repeating one in a minute's wait", () => {
    expect(musing(1_000)).toBe(musing(1_000 + lineMs - 1))
    const shown = Array.from({ length: Math.ceil(60_000 / lineMs) }, (_, step) => musing(1_000 + step * lineMs))
    expect(new Set(shown).size).toBe(shown.length)
  })

  it("names the running tool, and goes back to musing when it finishes", () => {
    expect(at(after([2_000, started]), 2_000)).toMatchObject({ line: { _tag: "Tool", kind: "recipeRead" } })
    expect(at(after([2_000, started], [3_000, finished]), 3_000)).toMatchObject({ line: { _tag: "Musing" } })
  })

  it("gives way to text at once and comes back once the chef is quiet", () => {
    const turn = after([5_000, text])
    expect(at(turn, 5_000)._tag).toBe("Away")
    // The page's clock may have been read before the text arrived.
    expect(at(turn, 4_900)._tag).toBe("Away")
    expect(at(turn, 5_000 + quietMs - 1)._tag).toBe("Away")
    expect(at(turn, 5_000 + quietMs)._tag).toBe("AtWork")
  })

  it("counts the seconds only after a long wait", () => {
    expect(at(after(), 1_000 + countedAfterMs - 1)).toMatchObject({ seconds: Option.none() })
    expect(at(after(), 1_000 + countedAfterMs + 400)).toMatchObject({ seconds: Option.some(20) })
  })

  it.each([{ _tag: "Done" }, { _tag: "Failed", reason: "timedOut" }])("leaves when the turn ends: $_tag", (end) => {
    expect(at(after([2_000, end]), 60_000)._tag).toBe("Away")
  })

  it("leaves when the Member stops the reply", () => {
    const stopped = conversationReducer(sent, { _tag: "Cut", key: 1, how: "stopped" })
    const entry = stopped[1]
    expect(entry?._tag === "Agent" && at(entry.turn, 2_000)._tag).toBe("Away")
  })
})

describe("shuffled", () => {
  it("holds every index once, the same for a seed and different between seeds", () => {
    for (const seed of [0, 1, 7, 4_294_967_295]) {
      expect([...shuffled(lines, seed)].sort((a, b) => a - b)).toEqual(Array.from({ length: lines }, (_, i) => i))
      expect(shuffled(lines, seed)).toEqual(shuffled(lines, seed))
    }
    expect(shuffled(lines, 1)).not.toEqual(shuffled(lines, 2))
  })
})

describe.each([
  ["en", en],
  ["uk", uk]
])("the chef's lines in %s", (_locale, dictionary) => {
  const { lines: idle, tools } = dictionary.chat.thinking

  it("are at least 25, all different", () => {
    expect(idle.length).toBeGreaterThanOrEqual(25)
    expect(new Set(idle).size).toBe(idle.length)
  })

  it("fit one line on a phone", () => {
    expect([...idle, ...Object.values(tools)].filter((line) => line.length > 32)).toEqual([])
  })
})

describe("a placeholder", () => {
  it("stands in for the chef's line until the reply ends", () => {
    const turn = after([1_000, { _tag: "Writing", id: "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c02", title: "Omelette" }])
    expect(at(turn, 1_000 + quietMs * 4)._tag).toBe("Away")
  })
})

describe("the chips of an answer", () => {
  it("show each kind of work once, by the run that says most", () => {
    const run = (callId: string, tool: string, outcome: ToolOutcome) => ({
      callId,
      tool,
      outcome: Option.some(outcome),
      changes: []
    })
    const runs = [
      run("a", "get_recipe", "failed"),
      run("b", "set_recipe_photo", "succeeded"),
      run("c", "find_recipe_photos", "succeeded")
    ]
    expect(onePerKind(runs).map((kept) => kept.callId)).toEqual(["c", "b"])
  })
})
