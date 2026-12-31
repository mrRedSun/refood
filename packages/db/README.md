# @refood/db

Postgres through `effect/sql` ([ADR 0006](../../docs/adr/0006-postgres-through-effect-sql.md)).

## Food.com catalogue

`FoodComCatalogueLive` implements `RecipeCatalogue` over v1's read-only Food.com SQLite file, opened in process with `node:sqlite`. `REFOOD_CATALOGUE_PATH` names the file, which is built by v1's `tools/catalog/build.py` and is never committed. The layer fails with `CatalogueUnavailable` when the file is missing or its metadata is not a ready catalogue of schema version 1.

Queries are English words. Each is quoted for FTS5, so input cannot add operators, and the index's Porter stemmer folds plurals. Recipes holding every word rank first, then recipes holding some, each by `bm25` with titles weighted eight times. Results carry ingredient names and the method, never amounts, at most ten per search. The tests build a small file with the same schema from invented recipes.

## Integration tests

Tests that need Postgres read `REFOOD_TEST_DATABASE_URL`, a server where the user may create databases. Each test file creates its own database, migrates it and drops it afterwards. Without the variable those tests are skipped, so `pnpm check` runs anywhere; CI always sets it.

To run them locally with Docker:

```sh
docker run --rm -d --name refood-test-db -p 54329:5432 -e POSTGRES_USER=refood -e POSTGRES_PASSWORD=refood postgres:16
REFOOD_TEST_DATABASE_URL=postgres://refood:refood@localhost:54329/postgres pnpm check
```
