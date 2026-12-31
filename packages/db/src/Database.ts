import { PgClient } from "@effect/sql-pg"
import { Config, Layer } from "effect"
import { Migrator } from "effect/sql"
import initial from "./migrations/0001_initial.ts"
import signInAndInvites from "./migrations/0002_sign_in_and_invites.ts"
import recipeTranslations from "./migrations/0003_recipe_translations.ts"
import telegramLinks from "./migrations/0005_telegram_links.ts"

/**
 * Migrations, in order. They are forward-only and must be safe to run while the previous release
 * is still serving: add first, backfill, and only remove in a later release.
 */
export const migrations = Migrator.fromRecord({
  "0001_initial": initial,
  "0002_sign_in_and_invites": signInAndInvites,
  "0003_recipe_translations": recipeTranslations,
  "0005_telegram_links": telegramLinks
})

const runMigrations = Migrator.make({})

/** Runs every migration that has not run yet. Postgres's lock on the migrations table keeps two processes from racing. */
export const migrate = runMigrations({ loader: migrations, table: "refood_migrations" })

/**
 * The Postgres client, from `DATABASE_URL`, with migrations applied before anything else uses it.
 * Only an app's entry point provides this layer.
 */
export const DatabaseLive = Layer.effectDiscard(migrate).pipe(
  Layer.provideMerge(
    PgClient.layerConfig({
      url: Config.Redacted("DATABASE_URL"),
      maxConnections: Config.succeed(10)
    })
  )
)
