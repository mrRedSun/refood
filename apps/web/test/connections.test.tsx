// @vitest-environment happy-dom
import { ConnectedClient, CreatedPersonalToken, PersonalToken, TelegramAccount } from "@refood/domain"
import { screen, waitFor, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { Effect, Option, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { emptyTokenForm, newToken, withScope } from "../src/features/connections/model.ts"
import { fakeApi, renderApp } from "./harness.tsx"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const claude = Schema.decodeUnknownSync(ConnectedClient)({
  id: "1f2e3d4c-5b6a-4978-8a9b-0c1d2e3f4a5b",
  clientName: "Claude",
  clientHost: "claude.ai",
  scopes: ["recipes:read"],
  createdAt: "2026-12-01T10:00:00.000Z"
})
const tokenJson = {
  id: "2a3b4c5d-6e7f-4081-92a3-b4c5d6e7f809",
  name: "Kitchen script",
  scopes: ["recipes:read"],
  createdAt: "2026-12-01T10:00:00.000Z",
  expiresAt: "2027-03-01T10:00:00.000Z"
}
const token = Schema.decodeUnknownSync(PersonalToken)(tokenJson)
const created = Schema.decodeUnknownSync(CreatedPersonalToken)({ token: tokenJson, secret: "rf_pat_invented" })
const account = Schema.decodeUnknownSync(TelegramAccount)({ userId: 4242, username: "marta_k", displayName: "Marta" })

const open = async (row: RegExp, api: Parameters<typeof fakeApi>[0] = {}) => {
  const user = userEvent.setup()
  renderApp("/profile", { api: fakeApi(api) })
  await user.click(await screen.findByRole("button", { name: row }))
  return { user, sheet: within(await screen.findByRole("dialog")) }
}

describe("the token form", () => {
  it("asks for a name and at least one thing the token may do", () => {
    expect(Option.isNone(newToken(emptyTokenForm))).toBe(true)
    const named = { ...emptyTokenForm, name: " Script " }
    expect(Option.getOrThrow(newToken(named))).toEqual({
      name: "Script",
      scopes: ["recipes:read", "plan:read", "household:read"],
      expiresInDays: 90
    })
    const nothing = named.scopes.reduce((form, scope) => withScope(form, scope, false), named)
    expect(Option.isNone(newToken(nothing))).toBe(true)
  })
})

describe("MCP clients", () => {
  it("shows the server address and copies it", async () => {
    const { user, sheet } = await open(/MCP clients/u)
    const address = `${window.location.origin}/mcp`
    expect(sheet.getByText(address)).toBeDefined()
    await user.click(sheet.getByRole("button", { name: "Copy" }))
    expect(await sheet.findByRole("button", { name: "Copied" })).toBeDefined()
    expect(await navigator.clipboard.readText()).toBe(address)
    expect(sheet.getByText("No apps connected yet.")).toBeDefined()
    expect(sheet.getByText("No tokens yet.")).toBeDefined()
  })

  it("lists connected apps and disconnects one", async () => {
    const revokeMcpClient = vi.fn(() => Effect.void)
    const { user, sheet } = await open(/MCP clients/u, { mcpClients: Effect.succeed([claude]), revokeMcpClient })
    expect(sheet.getByText(/^claude\.ai · connected .*2026/u)).toBeDefined()
    await user.click(sheet.getByRole("button", { name: "Disconnect Claude" }))
    expect(revokeMcpClient).toHaveBeenCalledWith(claude.id)
  })

  it("creates a token, shows its secret once, and revokes one", async () => {
    const createPersonalToken = vi.fn(() => Effect.succeed(created))
    const revokePersonalToken = vi.fn(() => Effect.void)
    const { user, sheet } = await open(/MCP clients/u, {
      personalTokens: Effect.succeed([token]),
      createPersonalToken,
      revokePersonalToken
    })
    await user.click(sheet.getByRole("button", { name: "Revoke Kitchen script" }))
    expect(revokePersonalToken).toHaveBeenCalledWith(token.id)
    await user.click(sheet.getByRole("button", { name: "Create a token" }))
    await user.type(sheet.getByRole("textbox", { name: "Token name" }), "Kitchen script")
    await user.click(sheet.getByRole("switch", { name: "Import Recipes" }))
    await user.click(sheet.getByRole("button", { name: "Create" }))
    expect(createPersonalToken).toHaveBeenCalledWith({
      name: "Kitchen script",
      scopes: ["recipes:read", "plan:read", "household:read", "import"],
      expiresInDays: 90
    })
    expect(await sheet.findByText("rf_pat_invented")).toBeDefined()
    await user.click(sheet.getByRole("button", { name: "Done" }))
    expect(sheet.queryByText("rf_pat_invented")).toBeNull()
  })

  it("offers a retry when the list cannot be loaded, and says when a write fails", async () => {
    let attempts = 0
    const mcpClients = Effect.suspend(() => {
      attempts += 1
      return attempts === 1 ? Effect.fail(new ApiUnavailable({ cause: "offline" })) : Effect.succeed([claude])
    })
    const { user, sheet } = await open(/MCP clients/u, {
      mcpClients,
      revokeMcpClient: () => Effect.fail(new ApiUnavailable({ cause: "offline" }))
    })
    expect(await sheet.findByText("Couldn't load this.")).toBeDefined()
    await user.click(sheet.getByRole("button", { name: "Try again" }))
    await user.click(await sheet.findByRole("button", { name: "Disconnect Claude" }))
    expect(await sheet.findByText("That didn't work. Try again.")).toBeDefined()
  })
})

describe("Telegram", () => {
  it("opens the bot to link an account", async () => {
    const { sheet } = await open(/Telegram/u)
    const link = sheet.getByRole("link", { name: "Link Telegram" })
    expect(link.getAttribute("href")).toBe("https://t.me/refood_app?start=link")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(sheet.getByText("No Telegram account linked yet.")).toBeDefined()
  })

  it("unlinks an account", async () => {
    const unlinkTelegram = vi.fn(() => Effect.void)
    const { user, sheet } = await open(/Telegram/u, {
      telegramAccounts: Effect.succeed([account]),
      unlinkTelegram
    })
    await user.click(sheet.getByRole("button", { name: "Unlink @marta_k" }))
    expect(unlinkTelegram).toHaveBeenCalledWith(account.userId)
  })

  it("looks again when the Member returns to the tab", async () => {
    let linked = false
    const telegramAccounts = Effect.sync(() => (linked ? [account] : []))
    renderApp("/profile", { api: fakeApi({ telegramAccounts }) })
    expect(await screen.findByText("Not linked")).toBeDefined()
    linked = true
    document.dispatchEvent(new Event("visibilitychange"))
    await waitFor(() => {
      expect(screen.getByText("Linked: @marta_k")).toBeDefined()
    })
  })
})
