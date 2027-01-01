# @refood/db

Postgres through `effect/sql` ([ADR 0006](../../docs/adr/0006-postgres-through-effect-sql.md)).

## Food.com catalogue

`FoodComCatalogueLive` implements `RecipeCatalogue` over v1's read-only Food.com SQLite file. `REFOOD_CATALOGUE_PATH` names the file, which is built by v1's `tools/catalog/build.py` and is never committed. The layer fails with `CatalogueUnavailable` when the file is missing or its metadata is not a ready catalogue of schema version 1.

The file is read with `node:sqlite` in one long-lived worker thread (`FoodComCatalogueWorker.ts`), which the layer's scope starts and terminates, because `node:sqlite` is synchronous and a broad search would otherwise stall every request on the app's thread. Node runs the worker's `.ts` source with type stripping, like the apps. Messages both ways are checked with the schemas in `CatalogueProtocol.ts`. Searches run one at a time; one that the worker does not answer within the timeout (2 seconds by default) fails with `CatalogueUnavailable`, and its worker is terminated and replaced, since a running SQLite query cannot be stopped another way.

Queries are English words. Each is quoted for FTS5, so input cannot add operators, and the index's Porter stemmer folds plurals. Recipes holding every word rank first, then recipes holding some, each by `bm25` with titles weighted eight times. Results carry ingredient names, the method and the source page's `url` (when it is an `http(s)` address), never amounts, at most ten per search. A row that does not parse is skipped and logged by id.

Every result is imported content: its text comes from Food.com, outside the Household. The adapter's own type, `FoodComRecipe`, carries `imported: true`; the `RecipeCatalogue` port in `packages/domain` does not carry that mark yet, so a caller holding only the port treats every catalogue result as imported content and marks the agent turn it enters.

The tests build a small file with the same schema from invented recipes.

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
- `KitchenNoteRepository`, `PlanRepository` (WeeklyPlans and MealSlots), `ShoppingListRepository` and `HouseholdRepository`: one versioned row each, with a tombstone on delete. `HouseholdRepository` also creates a Household and reads it with its Members. `Aggregates.ts` holds the update, delete and restore steps they share.
- `PantryRepository`: the PantryItems, one versioned row each, changed as a list that applies all or nothing under a lock on the Household's Pantry.
- `CheckpointRepository`: opens and closes checkpoints and undoes one, all or nothing, restoring each aggregate through its repository's restore step.
- `SilpoConnectionStoreLive` and `PrivateDataRepository`: a Member's own Silpo tokens and body data.
