import { PgClient } from "@effect/sql-pg"
import { Config, Context, Data, Effect, Layer, type Redacted, Schedule, Schema } from "effect"
import { Migrator, SqlClient } from "effect/sql"
import initial from "./migrations/0001_initial.ts"
import signInAndInvites from "./migrations/0002_sign_in_and_invites.ts"
import rowOrder from "./migrations/0003_row_order.ts"
import mcpOauth from "./migrations/0004_mcp_oauth.ts"
import recipeTranslations from "./migrations/0005_recipe_translations.ts"
import telegramLinks from "./migrations/0006_telegram_links.ts"
import chatAndImports from "./migrations/0007_chat_and_imports.ts"
import importRunner from "./migrations/0008_import_runner.ts"
import chatCards from "./migrations/0009_chat_cards.ts"
import photoLookups from "./migrations/0010_photo_lookups.ts"
import memberAvatars from "./migrations/0011_member_avatars.ts"
import pantry from "./migrations/0012_pantry.ts"
import photoAnswers from "./migrations/0013_photo_answers.ts"
import whatsNew from "./migrations/0014_whats_new.ts"
import chatPhotos from "./migrations/0015_chat_photos.ts"
import foodEstimates from "./migrations/0016_food_estimates.ts"
import chatCheckpoints from "./migrations/0017_chat_checkpoints.ts"
import recipeOrigins from "./migrations/0018_recipe_origins.ts"
import mealSlotEaters from "./migrations/0019_meal_slot_eaters.ts"
import chefModel from "./migrations/0020_chef_model.ts"
import foodCorrections from "./migrations/0021_food_corrections.ts"
import mealStates from "./migrations/0022_meal_states.ts"
import mealPreps from "./migrations/0023_meal_preps.ts"
import chatMessageIds from "./migrations/0024_chat_message_ids.ts"
import pushSubscriptions from "./migrations/0025_push_subscriptions.ts"
import cookingTimers from "./migrations/0026_cooking_timers.ts"

/**
 * Migrations, in order. They are forward-only and must be safe to run while the previous release
 * is still serving: add first, backfill, and only remove in a later release.
 */
const files = {
  "0001_initial": initial,
  "0002_sign_in_and_invites": signInAndInvites,
  "0003_row_order": rowOrder,
  "0004_mcp_oauth": mcpOauth,
  "0005_recipe_translations": recipeTranslations,
  "0006_telegram_links": telegramLinks,
  "0007_chat_and_imports": chatAndImports,
  "0008_import_runner": importRunner,
  "0009_chat_cards": chatCards,
  "0010_photo_lookups": photoLookups,
  "0011_member_avatars": memberAvatars,
  "0012_pantry": pantry,
  "0013_photo_answers": photoAnswers,
  "0014_whats_new": whatsNew,
  "0015_chat_photos": chatPhotos,
  "0016_food_estimates": foodEstimates,
  "0017_chat_checkpoints": chatCheckpoints,
  "0018_recipe_origins": recipeOrigins,
  "0019_meal_slot_eaters": mealSlotEaters,
  "0020_chef_model": chefModel,
  "0021_food_corrections": foodCorrections,
  "0022_meal_states": mealStates,
  "0023_meal_preps": mealPreps,
  "0024_chat_message_ids": chatMessageIds,
  "0025_push_subscriptions": pushSubscriptions,
  "0026_cooking_timers": cookingTimers
}

export const migrations = Migrator.fromRecord(files)

/** The number of the newest migration this build knows. */
const newestMigration = Math.max(...Object.keys(files).map((name) => Number.parseInt(name, 10)))

const runMigrations = Migrator.make({})

/** Runs every migration that has not run yet. Postgres's lock on the migrations table keeps two processes from racing. */
export const migrate = runMigrations({ loader: migrations, table: "refood_migrations" })

/**
 * Where Postgres is, for the few things that need a connection of their own rather than one from
 * the pool, such as `SilpoRefreshLock`.
 */
export class DatabaseUrl extends Context.Service<DatabaseUrl, Redacted.Redacted>()("@refood/db/DatabaseUrl") {}

const client = (url: Redacted.Redacted) =>
  Layer.merge(PgClient.layer({ url, maxConnections: 10 }), Layer.succeed(DatabaseUrl, url))

/**
 * The Postgres client, from `DATABASE_URL`, with migrations applied before anything else uses it.
 * Only an app's entry point provides this layer.
 */
export const DatabaseLive = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL")
    return Layer.effectDiscard(migrate).pipe(Layer.provideMerge(client(url)))
  })
)

export class SchemaBehind extends Data.TaggedError("SchemaBehind")<{ readonly expected: number }> {}

const AppliedRow = Schema.Struct({ newest: Schema.NullOr(Schema.Int) })

/** Succeeds once the database holds every migration this build knows; a newer schema is fine. */
export const awaitSchema = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient
  const applied = sql`SELECT max(migration_id) AS newest FROM refood_migrations`.pipe(
    Effect.flatMap((rows) => Schema.decodeUnknownEffect(AppliedRow)(rows[0])),
    Effect.map(({ newest }) => (newest ?? 0) >= newestMigration),
    // Before the first migration there is no table to read.
    Effect.orElseSucceed(() => false)
  )
  const ready = yield* applied.pipe(
    Effect.repeat({ schedule: Schedule.spaced("2 seconds"), until: (done) => done, times: 60 })
  )
  if (!ready) {
    yield* Effect.fail(new SchemaBehind({ expected: newestMigration }))
  }
})

/**
 * The client of a process that shares the database with the one that migrates it: it never changes
 * the schema, and waits up to two minutes for it before anything else uses it.
 */
export const AttachedDatabaseLive = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL")
    return Layer.effectDiscard(awaitSchema).pipe(Layer.provideMerge(client(url)))
  })
)
