import { SignInRequired } from "@refood/domain"
import { describe, expect, it } from "vitest"
import { UnexpectedFailure } from "../src/api/remote.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { returnToFor, sessionView } from "../src/session/session.ts"
import { marta } from "./fixtures.ts"

describe("sessionView", () => {
  it("waits, signs in, or shows the app", () => {
    expect(sessionView({ _tag: "Loading" }, false)).toEqual({ _tag: "Checking" })
    expect(sessionView({ _tag: "Failed", error: new SignInRequired() }, false)).toEqual({ _tag: "SignedOut" })
    expect(sessionView({ _tag: "Ready", value: marta }, false)).toEqual({ _tag: "SignedIn", member: marta })
  })

  it("offers a retry when the api cannot be reached", () => {
    expect(sessionView({ _tag: "Failed", error: new ApiUnavailable({ cause: "offline" }) }, false)).toEqual({
      _tag: "Unreachable"
    })
    expect(sessionView({ _tag: "Failed", error: new UnexpectedFailure({ cause: "bug" }) }, false)).toEqual({
      _tag: "Unreachable"
    })
  })

  it("shows the sign-in screen once the Member signed out here", () => {
    expect(sessionView({ _tag: "Ready", value: marta }, true)).toEqual({ _tag: "SignedOut" })
  })
})

describe("returnToFor", () => {
  it("passes on paths of this origin only", () => {
    expect(returnToFor("/profile?x=1")).toBe("/profile?x=1")
    expect(returnToFor("//elsewhere.example/")).toBe("/")
    expect(returnToFor("https://elsewhere.example/")).toBe("/")
  })
})
