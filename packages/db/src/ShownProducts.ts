import { type MemberId, ProductCandidate, type SilpoProductId } from "@refood/domain"
import { Context, Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

const Row = Schema.Struct({ product: ProductCandidate })

/**
 * The shop products a Member's chats have shown, as their cards keep them. It is how a product in
 * the cart gets its name and pack size after a restart, since Silpo answers no lookup by id.
 */
export class ShownProductRepository extends Context.Service<
  ShownProductRepository,
  {
    /** Each of `ids` that a card has shown this Member, as the newest card has it. */
    readonly shownTo: (memberId: MemberId, ids: readonly SilpoProductId[]) => Effect.Effect<readonly ProductCandidate[]>
  }
>()("@refood/db/ShownProductRepository") {}

export const ShownProductRepositoryLive = Layer.effect(
  ShownProductRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const scope = yield* HouseholdScope
    return ShownProductRepository.of({
      shownTo: Effect.fn("ShownProductRepository.shownTo")(function* (memberId, ids) {
        if (ids.length === 0) return []
        const rows = yield* Effect.orDie(sql`
          SELECT DISTINCT ON (product->>'productId') product
          FROM chat_cards c
            JOIN chat_threads t ON t.id = c.thread_id
            CROSS JOIN LATERAL jsonb_array_elements(
              CASE WHEN c.card->>'_tag' = 'Products' THEN c.card->'products' ELSE '[]'::jsonb END
            ) AS product
          WHERE t.member_id = ${memberId}
            AND t.household_id = ${scope.householdId}
            AND t.deleted_at IS NULL
            AND product->>'productId' IN ${sql.in([...ids])}
          ORDER BY product->>'productId', c.created_at DESC
        `)
        const decoded = yield* Effect.orDie(Schema.decodeUnknownEffect(Schema.Array(Row))(rows))
        return decoded.map((row) => row.product)
      })
    })
  })
)
