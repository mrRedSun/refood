import { describe, expect, it } from "vitest"
import { formatClock, idle, isDone, pause, remainingMs, reset, start } from "../src/index.ts"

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
