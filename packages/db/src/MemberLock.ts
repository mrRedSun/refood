import { AlreadyInHousehold, type MemberId } from "@refood/domain"
import { Effect, Option } from "effect"
import { SqlClient } from "effect/sql"

/**
 * Locks a Member's row for the rest of the transaction and checks that they have no Household, so
 * creating a Household and accepting an invite cannot both succeed for one Member.
 */
export const lockMemberWithoutHousehold = Effect.fnUntraced(function* (memberId: MemberId) {
  const sql = yield* SqlClient.SqlClient
  const rows = yield* sql<{ household_id: string | null }>`
    SELECT household_id FROM members WHERE id = ${memberId} FOR UPDATE
  `
  // The id comes from a session, which cannot outlive its Member's row.
  const member = yield* Effect.orDie(Effect.fromOption(Option.fromNullishOr(rows[0])))
  if (member.household_id !== null) {
    yield* Effect.fail(new AlreadyInHousehold())
  }
})
