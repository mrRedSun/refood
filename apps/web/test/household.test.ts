import { SignInRequired } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import {
  closedInviteSheet,
  householdSection,
  inviteReducer,
  orderMembers,
  parseHouseholdName
} from "../src/profile/household.ts"
import { createdInvite, household, marta } from "./fixtures.ts"

describe("householdSection", () => {
  it("has a case for each state of the request", () => {
    expect(householdSection({ _tag: "Loading" })).toEqual({ _tag: "Loading" })
    expect(householdSection({ _tag: "Ready", value: Option.none() })).toEqual({ _tag: "None" })
    expect(householdSection({ _tag: "Ready", value: Option.some(household) })).toEqual({
      _tag: "Ready",
      view: household
    })
  })

  it("says whether a failure needs a new sign-in or a retry", () => {
    expect(householdSection({ _tag: "Failed", error: new SignInRequired() })).toEqual({
      _tag: "Failed",
      signInRequired: true
    })
    expect(householdSection({ _tag: "Failed", error: new ApiUnavailable({ cause: "offline" }) })).toEqual({
      _tag: "Failed",
      signInRequired: false
    })
  })
})

describe("orderMembers", () => {
  it("puts the signed-in Member first", () => {
    expect(orderMembers(household.members, marta.id, "en").map((member) => member.displayName)).toEqual([
      "Marta Koval",
      "Taras Melnyk"
    ])
  })
})

describe("parseHouseholdName", () => {
  it("trims the name and refuses a blank or overlong one, as the api does", () => {
    expect(parseHouseholdName("  Koval kitchen ")).toEqual(Option.some("Koval kitchen"))
    expect(parseHouseholdName("   ")).toEqual(Option.none())
    expect(parseHouseholdName("x".repeat(81))).toEqual(Option.none())
  })
})

describe("inviteReducer", () => {
  it("opens on a request and shows the link when it arrives", () => {
    const creating = inviteReducer(closedInviteSheet, { _tag: "Requested" })
    expect(creating).toEqual({ open: true, status: { _tag: "Creating" } })
    expect(inviteReducer(creating, { _tag: "Created", created: createdInvite })).toEqual({
      open: true,
      status: { _tag: "Ready", created: createdInvite }
    })
    expect(inviteReducer(creating, { _tag: "Failed" }).status._tag).toBe("Failed")
  })

  it("drops an answer that arrives after the sheet was closed, keeping its content for the exit", () => {
    const closed = inviteReducer(inviteReducer(closedInviteSheet, { _tag: "Requested" }), { _tag: "Closed" })
    expect(closed.open).toBe(false)
    expect(inviteReducer(closed, { _tag: "Created", created: createdInvite })).toBe(closed)
    expect(inviteReducer(closed, { _tag: "Failed" })).toBe(closed)
  })
})
