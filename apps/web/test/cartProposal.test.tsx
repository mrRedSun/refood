// @vitest-environment happy-dom
import { screen, within } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { AgentEvent, ChatCardId, ChatHistoryMessage } from "@refood/domain"
import { Effect, Option, Schema, Stream } from "effect"
import { describe, expect, it, vi } from "vitest"
import { fakeApi, renderApp } from "./harness.tsx"
import { planIds, planKitchen } from "./planFixtures.ts"
import { setupViewTests } from "./setup.ts"

setupViewTests()

const event = Schema.decodeUnknownSync(AgentEvent)
const cardId = ChatCardId.make("5b0e2c9a-4f1d-4f7a-8b2e-6c9d1a3e5f70")

const action = {
  tool: "silpo_sync_cart",
  input: {
    mode: "set",
    items: [
      { productId: "tea", quantity: 2 },
      { productId: "salt", quantity: 0 },
      { productId: "apples", quantity: 1.5 }
    ]
  }
}

const cart = {
  products: [
    {
      productId: "tea",
      title: "Black tea",
      offer: {
        weighted: false,
        price: 45,
        oldPrice: 60,
        inStock: true,
        size: "100 g",
        image: "https://silpo.ua/t.png"
      },
      inCart: 0
    },
    { productId: "salt", title: "Sea salt", offer: { weighted: false, price: 30, inStock: true }, inCart: 1 },
    { productId: "apples", title: "Apples", offer: { weighted: true, price: 60, inStock: true }, inCart: 1 }
  ]
}

const history = [
  Schema.decodeUnknownSync(ChatHistoryMessage)({
    author: "agent",
    text: "Tap to change the cart.",
    at: "2027-01-01T10:00:00Z",
    holdsImported: true,
    changes: [],
    cards: [{ id: cardId, card: { _tag: "Proposal", action, state: "waiting", cart } }]
  })
]

describe("a proposed cart change", () => {
  it("lists every product and the estimate on its card, and shows the rest in a dialog", async () => {
    const apply = vi.fn(() => Stream.fromIterable([event({ _tag: "Done" })]))
    renderApp(`/chat?thread=${planIds.thread}`, {
      api: fakeApi({ apply, messages: () => Effect.succeed(history) }),
      kitchen: planKitchen()
    })
    const user = userEvent.setup()
    const details = await screen.findByRole("button", { name: "View details" })
    for (const title of ["Black tea", "Sea salt", "Apples"]) expect(screen.getByText(title)).toBeDefined()
    // 2 × 45 and 1.5 kg × 60; what is removed is not paid for.
    expect(screen.getByText("≈ UAH 180.00")).toBeDefined()

    await user.click(details)
    const dialog = within(await screen.findByRole("dialog", { name: "Cart change" }))
    expect(dialog.getByRole("heading", { name: "Remove" })).toBeDefined()
    expect(dialog.getByText("100 g · UAH 45.00 each")).toBeDefined()
    expect(dialog.getByText("Was UAH 60.00")).toBeDefined()
    expect(dialog.getByText("1 kg → 1.5 kg")).toBeDefined()
    expect(dialog.getByText("≈ UAH 180.00")).toBeDefined()
    // The photo comes from refood's own origin; the products without one get no picture.
    const photos = [...document.querySelectorAll('[role="dialog"] img')].map((image) => image.getAttribute("src"))
    expect(photos).toEqual([`/api/chat/cards/${cardId}/products/tea/photo`])

    await user.click(dialog.getByRole("button", { name: "Change the Silpo cart" }))
    expect(apply).toHaveBeenCalledWith(action, Option.some(cardId))
    expect(await screen.findByText("Applied")).toBeDefined()
    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
