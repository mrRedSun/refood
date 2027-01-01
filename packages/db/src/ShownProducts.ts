import { type ChatCardId, type MemberId, ProductCandidate, type SilpoProductId } from "@refood/domain"
import { Context, Effect, Layer, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope } from "./Scope.ts"

const Row = Schema.Struct({ product: ProductCandidate })
const PhotoRow = Schema.Struct({ image: Schema.String })

/**
 * The shop products a Member's chats have shown, as their cards keep them. It is how a product in
 * the cart gets its name and pack size after a restart, since Silpo answers no lookup by id.
 */
export class ShownProductRepository extends Context.Service<
  ShownProductRepository,
  {
    /** Each of `ids` that a card has shown this Member, as the newest card has it. */
    readonly shownTo: (memberId: MemberId, ids: readonly SilpoProductId[]) => Effect.Effect<readonly ProductCandidate[]>
    /**
     * Silpo's address of a product's photo as a proposal's card keeps it, for a Member who can read
     * that chat: its owner, or anyone of the Household when it is shared.
     */
    readonly proposedPhoto: (
      memberId: MemberId,
      cardId: ChatCardId,
      productId: SilpoProductId
    ) => Effect.Effect<Option.Option<string>>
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
      }),
      proposedPhoto: Effect.fn("ShownProductRepository.proposedPhoto")(function* (memberId, cardId, productId) {
        const rows = yield* Effect.orDie(sql`
          SELECT product->'offer'->>'image' AS image
          FROM chat_cards c
            JOIN chat_threads t ON t.id = c.thread_id
            CROSS JOIN LATERAL jsonb_array_elements(
              CASE WHEN c.card->>'_tag' = 'Proposal' THEN COALESCE(c.card->'cart'->'products', '[]'::jsonb) ELSE '[]'::jsonb END
            ) AS product
          WHERE c.id = ${cardId}
            AND t.household_id = ${scope.householdId}
            AND t.deleted_at IS NULL
            AND (t.member_id = ${memberId} OR t.shared_with_household)
            AND product->>'productId' = ${productId}
            AND product->'offer'->>'image' IS NOT NULL
          LIMIT 1
        `)
        const decoded = yield* Effect.orDie(Schema.decodeUnknownEffect(Schema.Array(PhotoRow))(rows))
        return Option.map(Option.fromUndefinedOr(decoded[0]), (row) => row.image)
      })
    })
  })
)
