# @refood/db

Postgres through `effect/sql` ([ADR 0006](../../docs/adr/0006-postgres-through-effect-sql.md)).

## Integration tests

Tests that need Postgres read `REFOOD_TEST_DATABASE_URL`, a server where the user may create databases. Each test file creates its own database, migrates it and drops it afterwards. Without the variable those tests are skipped, so `pnpm check` runs anywhere; CI always sets it.

To run them locally with Docker:

```sh
docker run --rm -d --name refood-test-db -p 54329:5432 -e POSTGRES_USER=refood -e POSTGRES_PASSWORD=refood postgres:16
REFOOD_TEST_DATABASE_URL=postgres://refood:refood@localhost:54329/postgres pnpm check
```

## Repositories

Every repository takes the caller's Household from `HouseholdScope`, never from an argument, and writes through `ChangeContext`, so each change lands in the open AgentCheckpoint in the same transaction.

- `RecipeRepository`: Recipes and their append-only RecipeRevisions.
- `KitchenNoteRepository`, `PlanRepository` (WeeklyPlans and MealSlots), `ShoppingListRepository` and `HouseholdRepository`: one versioned row each, with a tombstone on delete. `Aggregates.ts` holds the update, delete and restore steps they share.
- `CheckpointRepository`: opens and closes checkpoints and undoes one, all or nothing, restoring each aggregate through its repository's restore step.
- `SilpoConnectionStoreLive` and `PrivateDataRepository`: a Member's own Silpo tokens and body data.
