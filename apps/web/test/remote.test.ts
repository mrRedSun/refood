import { Cause, Data, Exit } from "effect"
import { describe, expect, it } from "vitest"
import { loading, outcomeOf, remoteReducer, UnexpectedFailure, type Remote } from "../src/api/remote.ts"

class Boom extends Data.TaggedError("Boom")<{}> {}

describe("remoteReducer", () => {
  const ready: Remote<number, Boom> = { _tag: "Ready", value: 1 }
  const failed: Remote<number, Boom> = { _tag: "Failed", error: new Boom() }

  it("shows Loading on a retry after a failure, and keeps data while it refreshes", () => {
    expect(remoteReducer(failed, { _tag: "Started" })).toEqual(loading)
    expect(remoteReducer(ready, { _tag: "Started" })).toBe(ready)
  })

  it("replaces whatever was there with a result", () => {
    expect(remoteReducer(loading, { _tag: "Succeeded", value: 2 })).toEqual({ _tag: "Ready", value: 2 })
    expect(remoteReducer(ready, { _tag: "Failed", error: new Boom() })._tag).toBe("Failed")
  })
})

describe("outcomeOf", () => {
  it("keeps values and typed errors", () => {
    expect(outcomeOf(Exit.succeed(3))).toEqual({ _tag: "Ok", value: 3 })
    const outcome = outcomeOf(Exit.fail(new Boom()))
    expect(outcome._tag === "Err" && outcome.error._tag).toBe("Boom")
  })

  it("turns a defect into UnexpectedFailure and an interruption into nothing to show", () => {
    const defect = outcomeOf(Exit.die(new Error("broken")))
    expect(defect._tag === "Err" && defect.error).toBeInstanceOf(UnexpectedFailure)
    expect(outcomeOf(Exit.failCause(Cause.interrupt()))._tag).toBe("Interrupted")
  })
})
