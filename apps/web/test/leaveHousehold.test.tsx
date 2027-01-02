// @vitest-environment happy-dom
import { MemberNotFound } from "@refood/domain"
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable, type WebApiShape } from "../src/api/WebApi.ts"
import { household, ids } from "./fixtures.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const withoutTaras = { ...household, members: household.members.filter((member) => member.id !== ids.taras) }

describe("removing a Member and leaving the Household", () => {
  it("removes another Member after saying what happens, and shows the Household without them", async () => {
    const user = userEvent.setup()
    let current = household
    const removeMember = vi.fn<WebApiShape["removeMember"]>(() =>
      Effect.sync(() => {
        current = withoutTaras
      })
    )
    renderApp("/profile", {
      api: fakeApi({ currentHousehold: Effect.sync(() => Option.some(current)), removeMember })
    })
    await user.click(await screen.findByRole("button", { name: "Remove Taras Melnyk from the household" }))
    const sheet = await screen.findByRole("dialog", { name: "Remove Taras Melnyk from Koval kitchen?" })
    expect(within(sheet).getByText(/signed out everywhere, in Telegram and in connected apps too/)).toBeDefined()
    expect(removeMember).not.toHaveBeenCalled()

    await user.click(within(sheet).getByRole("button", { name: "Remove Taras Melnyk" }))
    expect(removeMember).toHaveBeenCalledWith(ids.taras)
    expect(await screen.findByText("Taras Melnyk was removed from the household")).toBeDefined()
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Remove Taras Melnyk from the household" })).toBeNull()
    })
    // Nobody is offered a button to remove themselves: they leave.
    expect(screen.queryByRole("button", { name: "Remove Marta Koval from the household" })).toBeNull()
  })

  it("says so when the Member had gone already", async () => {
    const user = userEvent.setup()
    renderApp("/profile", {
      api: fakeApi({ removeMember: () => Effect.fail(new MemberNotFound()) })
    })
    await user.click(await screen.findByRole("button", { name: "Remove Taras Melnyk from the household" }))
    await user.click(await screen.findByRole("button", { name: "Remove Taras Melnyk" }))
    expect(await screen.findByText("Taras Melnyk is no longer in the household")).toBeDefined()
  })

  it("leaves, forgets this device and shows the sign-in screen", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem("refood.cooking.some-member", "{}")
    const removeMember = vi.fn<WebApiShape["removeMember"]>(() => Effect.void)
    renderApp("/profile", { api: fakeApi({ removeMember }) })
    await user.click(await screen.findByRole("button", { name: "Leave the household" }))
    const sheet = await screen.findByRole("dialog", { name: "Leave Koval kitchen?" })
    expect(within(sheet).queryByText(/last member/)).toBeNull()
    await user.click(within(sheet).getByRole("button", { name: "Leave Koval kitchen" }))
    expect(removeMember).toHaveBeenCalledWith(ids.marta)
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeDefined()
    expect(window.localStorage.getItem("refood.cooking.some-member")).toBeNull()
  })

  it("tells the last Member that the Household stays, and keeps them in when leaving fails", async () => {
    const user = userEvent.setup()
    const alone = { ...household, members: household.members.filter((member) => member.id === ids.marta) }
    renderApp("/profile", {
      api: fakeApi({
        currentHousehold: Effect.succeed(Option.some(alone)),
        removeMember: () => Effect.fail(new ApiUnavailable({ cause: "offline" }))
      })
    })
    await user.click(await screen.findByRole("button", { name: "Leave the household" }))
    const sheet = await screen.findByRole("dialog", { name: "Leave Koval kitchen?" })
    expect(within(sheet).getByText("You're its last member, so the household stays, with nobody in it.")).toBeDefined()
    await user.click(within(sheet).getByRole("button", { name: "Leave Koval kitchen" }))
    expect(await screen.findByText("Couldn't leave the household. Try again.")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull()
  })
})
