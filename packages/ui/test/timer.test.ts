import { describe, expect, it } from "vitest"
import {
  extend,
  formatClock,
  idle,
  isDone,
  pause,
  remainingMs,
  reset,
  start,
  timerFace,
  type TimerFace,
  type TimerState
} from "../src/index.ts"

describe("step timer", () => {
  it("counts down from its end time", () => {
    const running = start(idle(60_000), 1_000)
    expect(running).toEqual({ _tag: "Running", durationMs: 60_000, endsAt: 61_000 })
    expect(remainingMs(running, 31_000)).toBe(30_000)
    expect(isDone(running, 60_999)).toBe(false)
    expect(isDone(running, 61_000)).toBe(true)
    expect(remainingMs(running, 120_000)).toBe(0)
  })

  it("keeps what is left across a pause", () => {
    const paused = pause(start(idle(60_000), 0), 20_000)
    expect(paused).toEqual({ _tag: "Paused", durationMs: 60_000, remainingMs: 40_000 })
    expect(remainingMs(paused, 999_999)).toBe(40_000)
    const resumed = start(paused, 100_000)
    expect(remainingMs(resumed, 110_000)).toBe(30_000)
    expect(reset(resumed)).toEqual(idle(60_000))
  })

  it("formats the clock", () => {
    expect(formatClock(0)).toBe("0:00")
    expect(formatClock(1)).toBe("0:01")
    expect(formatClock(59_000)).toBe("0:59")
    expect(formatClock(180_000)).toBe("3:00")
    expect(formatClock(5_400_000)).toBe("1:30:00")
  })
})

describe("the face of a timer", () => {
  it.each([
    [idle(60_000), "standing"],
    [{ _tag: "Paused", durationMs: 60_000, remainingMs: 60_000 }, "paused"],
    [{ _tag: "Paused", durationMs: 60_000, remainingMs: 59_000 }, "paused"],
    [{ _tag: "Running", durationMs: 60_000, endsAt: 1_001 }, "running"],
    [{ _tag: "Running", durationMs: 60_000, endsAt: 1_000 }, "ended"]
  ] satisfies readonly (readonly [TimerState, TimerFace])[])("of %o is %s", (state, face) => {
    expect(timerFace(state, remainingMs(state, 1_000))).toBe(face)
  })
})

describe("extend", () => {
  const longest = 3_600_000

  it("moves the end of a running timer, and sets one that ran out going again", () => {
    const running: TimerState = { _tag: "Running", durationMs: 600_000, endsAt: 301_000 }
    expect(extend(running, 5, 1_000, longest)).toEqual({ _tag: "Running", durationMs: 600_000, endsAt: 601_000 })
    expect(extend(running, 5, 901_000, longest)).toEqual({ _tag: "Running", durationMs: 600_000, endsAt: 1_201_000 })
  })

  it("keeps a paused timer paused, and its whole at least as long as what is left", () => {
    const paused: TimerState = { _tag: "Paused", durationMs: 600_000, remainingMs: 590_000 }
    expect(extend(paused, 5, 0, longest)).toEqual({ _tag: "Paused", durationMs: 890_000, remainingMs: 890_000 })
    expect(extend(paused, -1, 0, longest)).toEqual({ _tag: "Paused", durationMs: 600_000, remainingMs: 530_000 })
  })

  it("stays between nothing and the longest timer", () => {
    expect(remainingMs(extend(idle(30_000), -1, 0, longest), 0)).toBe(0)
    expect(remainingMs(extend(idle(longest), 5, 0, longest), 0)).toBe(longest)
  })
})
