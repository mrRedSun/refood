import { PgClient } from "@effect/sql-pg"
import { Config, Context, Effect, Layer, type Redacted } from "effect"
import { Migrator } from "effect/sql"
import initial from "./migrations/0001_initial.ts"
import signInAndInvites from "./migrations/0002_sign_in_and_invites.ts"
import rowOrder from "./migrations/0003_row_order.ts"
import mcpOauth from "./migrations/0004_mcp_oauth.ts"
import recipeTranslations from "./migrations/0005_recipe_translations.ts"
import telegramLinks from "./migrations/0006_telegram_links.ts"
import chatAndImports from "./migrations/0007_chat_and_imports.ts"

/**
 * Migrations, in order. They are forward-only and must be safe to run while the previous release
 * is still serving: add first, backfill, and only remove in a later release.
 */
export const migrations = Migrator.fromRecord({
  "0001_initial": initial,
  "0002_sign_in_and_invites": signInAndInvites,
  "0003_row_order": rowOrder,
  "0004_mcp_oauth": mcpOauth,
  "0005_recipe_translations": recipeTranslations,
  "0006_telegram_links": telegramLinks,
  "0007_chat_and_imports": chatAndImports
})

const runMigrations = Migrator.make({})

/** Runs every migration that has not run yet. Postgres's lock on the migrations table keeps two processes from racing. */
export const migrate = runMigrations({ loader: migrations, table: "refood_migrations" })

/**
 * Where Postgres is, for the few things that need a connection of their own rather than one from
 * the pool, such as `SilpoRefreshLock`.
 */
export class DatabaseUrl extends Context.Service<DatabaseUrl, Redacted.Redacted>()("@refood/db/DatabaseUrl") {}

/**
 * The Postgres client, from `DATABASE_URL`, with migrations applied before anything else uses it.
 * Only an app's entry point provides this layer.
 */
export const DatabaseLive = Layer.unwrap(
  Effect.gen(function* () {
    const url = yield* Config.Redacted("DATABASE_URL")
    return Layer.effectDiscard(migrate).pipe(
      Layer.provideMerge(PgClient.layer({ url, maxConnections: 10 })),
      Layer.merge(Layer.succeed(DatabaseUrl, url))
    )
  })
)
