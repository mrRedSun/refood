# @refood/db

Postgres through `effect/sql` ([ADR 0006](../../docs/adr/0006-postgres-through-effect-sql.md)).

## Integration tests

Tests that need Postgres read `REFOOD_TEST_DATABASE_URL`, a server where the user may create databases. Each test file creates its own database, migrates it and drops it afterwards. Without the variable those tests are skipped, so `pnpm check` runs anywhere; CI always sets it.

To run them locally with Docker:

```sh
docker run --rm -d --name refood-test-db -p 54329:5432 -e POSTGRES_USER=refood -e POSTGRES_PASSWORD=refood postgres:16
REFOOD_TEST_DATABASE_URL=postgres://refood:refood@localhost:54329/postgres pnpm check
```
