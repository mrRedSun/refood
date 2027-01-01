import { Context, type Option } from "effect"
import type { AgentCheckpointId, HouseholdId, MemberId, RecipeOrigin } from "@refood/domain"

/**
 * Who is calling, from the authenticated context: the Member and their Household. Every
 * repository reads its Household from here, never from an argument, so a caller can only reach
 * their own Household's rows.
 */
export class HouseholdScope extends Context.Service<
  HouseholdScope,
  { readonly memberId: MemberId; readonly householdId: HouseholdId }
>()("@refood/db/HouseholdScope") {}

/**
 * Required by every mutating repository method: the author of the change and, for an agent turn,
 * the open AgentCheckpoint its entries go into. An outside MCP client's call opens a checkpoint of
 * its own, so `checkpoint` is none only for a Member's own edit in the app. `origin` is where the
 * words the change writes came from, which a Recipe keeps with each revision.
 */
export class ChangeContext extends Context.Service<
  ChangeContext,
  { readonly checkpoint: Option.Option<AgentCheckpointId>; readonly origin: RecipeOrigin }
>()("@refood/db/ChangeContext") {}
