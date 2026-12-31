# Postgres through effect/sql, not Drizzle

The architecture named Drizzle for Postgres. Drizzle has no driver for Effect 4: `@effect/sql-drizzle` targets Effect 3, and Drizzle's own Effect build covers SQLite on Effect 3 only. A Promise-based Drizzle driver would run its queries outside the Effect fiber, so they would not join an Effect transaction, and "row changes and their AgentCheckpoint entries commit in the same transaction" could not hold. `packages/db` therefore talks to Postgres through `effect/sql` with `@effect/sql-pg`.

## Decision

- Queries are `effect/sql` statements, run inside `SqlClient.withTransaction` where a change and its checkpoint entries must commit together.
- Rows are parsed with `Schema` on the way out, as for every other boundary.
- Migrations are Effects in `packages/db/src/migrations/`, named `<id>_<name>`, run in order by `effect/sql`'s `Migrator` before the app serves. They are forward-only.
- Constraints and triggers in the schema restate the domain's invariants, such as append-only RecipeRevisions.

## Considered Options

- **Drizzle through a Promise driver**: typed query building, but transactions would not compose with Effect, which is the property the checkpoint design depends on.
- **Drizzle for schema and migrations only**: two definitions of every table, a Drizzle one and a `Schema` one, for little gain.

## Consequences

- SQL is written by hand, so each repository has integration tests against a real Postgres.
- If Drizzle ships an Effect 4 Postgres driver, this can be revisited per repository without a data migration.
