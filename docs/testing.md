# Testing

`pnpm check` is the one gate: format, workspace layout, lint, typecheck and every test. CI runs it with a Postgres 16 service, so the tests below that need a database always run there.

## Tests that need Postgres

Two suites run against a real Postgres, read from `REFOOD_TEST_DATABASE_URL`: a server where the user may create databases. Without the variable they are skipped, and Vitest names the reason in the skipped suite's title, so `pnpm check` still runs anywhere.

- `packages/db/test/`: the repositories and migrations. Each file creates its own database and drops it afterwards.
- `apps/api/test/e2e/`: the assembled api over real HTTP, described below.

### With Docker

```sh
docker run --rm -d --name refood-test-db -p 54329:5432 \
  -e POSTGRES_USER=refood -e POSTGRES_PASSWORD=refood postgres:16
REFOOD_TEST_DATABASE_URL=postgres://refood:refood@localhost:54329/postgres pnpm check
docker stop refood-test-db
```

### Without Docker

With Postgres 16 installed (`/usr/lib/postgresql/16/bin` on Debian and Ubuntu), a throwaway server in a temporary directory works too, run as a user other than root:

```sh
PGBIN=/usr/lib/postgresql/16/bin
"$PGBIN/initdb" -D /tmp/refood-pg -U refood --auth=trust
"$PGBIN/pg_ctl" -D /tmp/refood-pg -o "-p 54329 -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/refood-pg.log start
REFOOD_TEST_DATABASE_URL=postgres://refood@127.0.0.1:54329/postgres pnpm check
"$PGBIN/pg_ctl" -D /tmp/refood-pg stop && rm -rf /tmp/refood-pg
```

To run only the end-to-end suite, use `pnpm vitest run apps/api/test/e2e` with the same variable.

## The api end to end

`apps/api/test/e2e/` starts the api the way `main.ts` does, through `makeServer` in `apps/api/src/App.ts`, and talks to it over HTTP on a port the OS picks. Only two parts differ from production:

- **Settings** are given directly: the public origin is `https://refood.test`, as if behind the TLS proxy the app runs behind, and the test browser sends that origin's addresses to the real socket.
- **The model** is a scripted `LanguageModel` that translates from a small dictionary and records each call. A line it has no translation for fails the test.

Everything else is the live code: the migrations run on a new, empty database, sign-in goes through OIDC discovery, keys and token exchange against an issuer running in the test process (`apps/api/test/support/FakeIssuer.ts`), and sessions, Households, invites, Recipes and the translation cache are stored in Postgres. The rest of the configuration (`DATABASE_URL`, `MODEL_API_KEY`) comes from a `ConfigProvider` holding only those values, so nothing from your environment leaks in.

The test browser keeps cookies, sends `Origin` the way a browser does (on every request that is not a plain `GET`), and follows redirects by hand, refusing any host but the app and the test issuer, so the suite never leaves localhost. The app's own `fetch` reaches loopback addresses only while the suite runs; anything else fails before it connects and is recorded, so a scenario can assert that nothing went out. Uploaded images go to a temporary directory.

The scenarios:

1. `/health` answers.
2. Signing in: `/auth/me` is refused, then the whole redirect through the issuer sets the session cookie and `/auth/me` returns the Member. A replayed callback is refused, and signing out ends the session.
3. A Member creates a Household and an invite. A second Member opens the link, signs in on the way, sees the confirm page (no JavaScript), joins by posting it, and both see the Household. The invite cannot be used again.
4. A Recipe's life: create, list and search, read, revise, a stale revision answered with `409`, history, diff, restore, delete and undelete.
5. Translation: the first read in Ukrainian calls the model once, the second comes from the cache, and after eviction the model is asked again.
6. Isolation: a Member of another Household gets `404` for that Household's Recipe and its translations, and nothing reaches the model.
7. CSRF: a write without the app's `Origin`, or with another one, is refused and changes nothing, the invite form included.
8. Graceful shutdown: with a translation held inside the model, closing the server stops new connections, lets that request finish, and then closes the database pool.

`features.test.ts` runs the same app with Silpo configured (an invented token key, and no SilpoConnection):

1. Photos: an uploaded JPEG becomes a new revision, is served as WebP (full size and thumbnail) to its Household, is `404` to another and `401` signed out; a stale revision is `409` and a non-image `415`. A pasted link to a loopback address, or over `http`, is refused before any connection.
2. A week's plan: two slots, the day's macro total complete where every line has nutrition and partial where none has, the shopping list built from the plan, and another Household seeing none of it nor planning its Recipe.
3. `/mcp`: a client registers dynamically, the Member consents through the broker with PKCE, and the token lists the tools (none that checks out or pays), reads the Household's Recipes, is refused `delete_recipe` without `refood:destructive`, and gets `NotFound` for another Household's Recipe.
4. Silpo: matching and syncing a list, over HTTP and as the MCP tool, is refused as not connected, the list is unchanged, and nothing tried to leave the machine.

Skipped until the wiring lands, each title naming what it waits for: imports from pasted text and from a local web page (the api composes `ImportJobs.unavailable`, and `makeServer` has no seam for the guarded fetcher), the photo finder (its `HttpClient` is the live one), and the empty-allowlist dry run against a fake Silpo MCP server (no route stores a SilpoConnection, and the Silpo MCP URL is fixed).
