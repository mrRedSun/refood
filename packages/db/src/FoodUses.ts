import { type Ingredient, type MemberId, type HouseholdId, RecipeContent, ToolCard } from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { SqlClient } from "effect/sql"

// The ingredient lines whose foods need figures: those of live Recipes and of the Recipes chat cards
// show. Read for the background estimates and the list of gaps, which belong to no Household, and
// for one Member's screens, which see only their Household's.

/** How long a card that saved nothing still asks for figures. */
const cardsShownDays = 30

/** One Recipe, saved or shown in a chat, as far as its foods go. */
export interface UsedRecipe {
  readonly title: string
  readonly ingredients: readonly Ingredient[]
  /** A saved Recipe, not a card. */
  readonly saved: boolean
}

const decodeContent = Schema.decodeUnknownOption(RecipeContent)
const decodeCard = Schema.decodeUnknownOption(ToolCard)

const saved = (content: unknown): readonly UsedRecipe[] =>
  Option.toArray(Option.map(decodeContent(content), ({ title, ingredients }) => ({ title, ingredients, saved: true })))

const shown = (card: unknown): readonly UsedRecipe[] =>
  Option.toArray(decodeCard(card)).flatMap((found) =>
    found._tag === "Suggestion" || found._tag === "Recipe"
      ? [{ title: found.content.title, ingredients: found.content.ingredients, saved: false }]
      : []
  )

/** Whose lines to read: everyone's, or what one Member of a Household can see. */
export interface UsedBy {
  readonly householdId: HouseholdId
  readonly memberId: MemberId
}

/** A row that a later release wrote and this one cannot read is passed over. */
export const usedRecipes = Effect.fn("usedRecipes")(function* (by: Option.Option<UsedBy>) {
  const sql = yield* SqlClient.SqlClient
  const recipes = yield* sql<{ content: unknown }>`
    SELECT v.content FROM recipes r JOIN recipe_revisions v ON v.id = r.current_revision_id
    WHERE r.deleted_at IS NULL AND v.content IS NOT NULL
      ${Option.match(by, { onNone: () => sql``, onSome: ({ householdId }) => sql`AND r.household_id = ${householdId}` })}
  `
  const cards = yield* sql<{ card: unknown }>`
    SELECT c.card FROM chat_cards c JOIN chat_threads t ON t.id = c.thread_id
    WHERE t.deleted_at IS NULL AND c.created_at > now() - ${cardsShownDays} * interval '1 day'
      ${Option.match(by, {
        onNone: () => sql``,
        onSome: ({ householdId, memberId }) =>
          sql`AND t.household_id = ${householdId} AND (t.member_id = ${memberId} OR t.shared_with_household)`
      })}
  `
  return [...recipes.flatMap(({ content }) => saved(content)), ...cards.flatMap(({ card }) => shown(card))]
}, Effect.orDie)
