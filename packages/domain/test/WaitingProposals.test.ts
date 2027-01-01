import { describe, expect, it } from "@effect/vitest"
import { ChatCard, ChatCardId, SilpoProductId, ToolCard, waitingProposals } from "../src/index.ts"

const id = (n: number) => ChatCardId.make(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`)

const proposal = (n: number, tool: string, state: "waiting" | "applied" = "waiting") =>
  ChatCard.make({ id: id(n), card: ToolCard.cases.Proposal.make({ action: { tool, input: {} }, state }) })

const filled = (n: number) =>
  ChatCard.make({
    id: id(n),
    card: ToolCard.cases.CartChange.make({ diff: [{ productId: SilpoProductId.make("a"), from: 0, to: 1 }] })
  })

describe("waitingProposals", () => {
  it.each([
    { name: "keeps a waiting one", messages: [[proposal(1, "delete_recipe")]], waiting: [1] },
    { name: "drops an applied one", messages: [[proposal(1, "delete_recipe", "applied")]], waiting: [] },
    {
      name: "drops a cart change a later filling overtook",
      messages: [[proposal(1, "silpo_sync_cart"), proposal(2, "delete_recipe")], [filled(3)]],
      waiting: [2]
    },
    {
      name: "keeps the newer of two cart proposals",
      messages: [[proposal(1, "silpo_sync_cart")], [proposal(2, "silpo_sync_cart")]],
      waiting: [2]
    },
    {
      name: "drops one overtaken by a cart proposal since applied",
      messages: [[proposal(1, "silpo_sync_cart")], [proposal(2, "silpo_sync_cart", "applied")]],
      waiting: []
    },
    {
      name: "keeps a cart proposal beside the filling of its own reply",
      messages: [[filled(1), proposal(2, "silpo_sync_cart")]],
      waiting: [2]
    }
  ])("$name", ({ messages, waiting }) => {
    expect(waitingProposals(messages.map((cards) => ({ cards }))).map((found) => found.cardId)).toStrictEqual(
      waiting.map(id)
    )
  })
})
