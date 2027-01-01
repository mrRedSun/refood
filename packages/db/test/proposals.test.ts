import { assert, describe, layer } from "@effect/vitest"
import { ChatCardId, ChatThreadId, ChatThreadStore, HouseholdId, MemberId, ToolCard } from "@refood/domain"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"
import { ChatThreadStoreLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const olia = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a11"), householdId: home }
const taras = { memberId: MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a12"), householdId: home }
const thread = ChatThreadId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c01")
const card = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c51")

const action = { tool: "delete_recipe", input: { id: "x", version: 1 } }
const proposal = ToolCard.cases.Proposal.make({ action, state: "waiting" })

describe.skipIf(!hasTestDatabase)("a proposal kept in a thread", () => {
  layer(TestDatabase)((it) => {
    it.effect("is taken by its owner once, until it is released", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home')`
        for (const [member, name] of [
          [olia, "Оля"],
          [taras, "Тарас"]
        ] as const) {
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${member.memberId}, ${home}, ${`subject-${member.memberId}`}, ${name}, 'uk')
          `
        }
        yield* sql`
          INSERT INTO chat_threads (id, member_id, household_id, provider_session_id, shared_with_household)
          VALUES (${thread}, ${olia.memberId}, ${home}, ${thread}, true)
        `
        const threads = yield* Effect.provide(ChatThreadStore, ChatThreadStoreLive)
        yield* threads.showCard(olia, thread, { id: card, card: proposal })

        // Another Member reads a shared thread and applies nothing from it.
        assert.isTrue(Option.isNone(yield* threads.claimProposal(taras, action, Option.some(card))))
        const claimed = yield* threads.claimProposal(olia, action, Option.some(card))
        assert.deepStrictEqual(claimed, Option.some({ action, cardIds: [card] }))
        assert.isTrue(Option.isNone(yield* threads.claimProposal(olia, action, Option.some(card))))

        // The reply being saved after the tap leaves it applied.
        yield* threads.showCard(olia, thread, { id: card, card: proposal })
        assert.isTrue(Option.isNone(yield* threads.claimProposal(olia, action, Option.some(card))))

        yield* threads.releaseProposals(olia, [card])
        // A tap with no card id, from an older page, takes the card of the same change.
        const byAction = yield* threads.claimProposal(olia, action, Option.none())
        assert.deepStrictEqual(byAction, Option.some({ action, cardIds: [card] }))

        // A cart proposal that a later message's filling overtook no longer fits the cart.
        const cart = { tool: "silpo_sync_cart", input: { items: [], mode: "set" } }
        const filled = ToolCard.cases.CartChange.make({ diff: [] })
        const old = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c52")
        const later = ChatCardId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c53")
        yield* threads.showCard(olia, thread, { id: old, card: { _tag: "Proposal", action: cart, state: "waiting" } })
        yield* threads.showCard(olia, thread, { id: later, card: filled })
        yield* sql`UPDATE chat_cards SET position = CASE WHEN id = ${old} THEN 1 ELSE 2 END
          WHERE id IN (${old}, ${later})`
        assert.isTrue(Option.isNone(yield* threads.claimProposal(olia, cart, Option.some(old))))
      })
    )
  })
})
