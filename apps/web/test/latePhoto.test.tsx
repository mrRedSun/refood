// @vitest-environment happy-dom
import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { useLookForPhotos } from "../src/api/useLookForPhotos.ts"

describe("looking again for a late photo", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("reads again after each of the server's tries, only while something lacks a photo", () => {
    vi.useFakeTimers()
    const read = vi.fn()
    const { rerender } = renderHook(
      ({ waiting }) => {
        useLookForPhotos(waiting, read)
      },
      { initialProps: { waiting: "recipe" } }
    )
    vi.advanceTimersByTime(150_000)
    expect(read).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(30 * 60_000)
    expect(read).toHaveBeenCalledTimes(3)

    rerender({ waiting: "" })
    vi.advanceTimersByTime(30 * 60_000)
    expect(read).toHaveBeenCalledTimes(3)
  })
})
