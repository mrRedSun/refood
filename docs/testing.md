# Testing

`pnpm check` is the one gate: format, workspace layout, lint, typecheck and every test. CI runs the same parts at once, in separate jobs: lint, the static checks, and the tests in two shards (`vitest run --shard=N/2`), each shard with a Postgres 16 service, so the tests below that need a database always run there. A last job named `pnpm check` passes only when all of them do, and `pnpm check:workspace` fails if a part of the `check` script is missing from the workflow.

## Tests that fail by chance

A check that fails when nothing is broken makes every red check mean less and keeps pull requests waiting for reruns. So a test that passes and fails on the same code is fixed at once or removed completely (the owner's rule, 2027-01-02):

- Whoever meets one reports it on the issue they are working on, and PVE makes it somebody's next task, ahead of features.
- First show that the test is at fault and not the app: make it fail on purpose, for example with a slowed step or many runs at once, and then show that the fix holds over many repeats.
- No skip, no retry and no longer sleep. A `TestClock` moves only once what runs on real time, such as encryption, files or the network, has reached the point the test waits for.
- The web app's screen tests share one limit for `findBy` and `waitFor`, set in `apps/web/test/setup.ts` for a busy machine. A test gives no shorter one of its own.
- When it can't be made reliable quickly, delete it, and the pull request says what is no longer covered.

The same holds for the builds: a download in an image build tries again on its own when the connection drops, with a time limit, and a checksum that differs still stops it.

## Tests that need Postgres

Three suites run against a real Postgres, read from `REFOOD_TEST_DATABASE_URL`: a server where the user may create databases. Without the variable they are skipped, and Vitest names the reason in the skipped suite's title, so `pnpm check` still runs anywhere.

- `packages/db/test/`: the repositories and migrations. Each file creates its own database and drops it afterwards.
- `apps/api/test/e2e/`: the assembled api over real HTTP, described below.
- `apps/bot/test/agent.test.ts`: the bot's handlers over the live agent, tools and repositories, with a scripted model and a fake Bot API. It links a Member, talks in two threads, undoes a change and resets a thread. The other bot tests need no database.

The server must be UTF-8 with a locale that knows Cyrillic letters, as in production, because one test searches Ukrainian titles in another case. The `postgres` image's default does.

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
"$PGBIN/initdb" -D /tmp/refood-pg -U refood --auth=trust --encoding=UTF8 --locale=C.UTF-8
"$PGBIN/pg_ctl" -D /tmp/refood-pg -o "-p 54329 -k /tmp -c listen_addresses=127.0.0.1" -l /tmp/refood-pg.log start
REFOOD_TEST_DATABASE_URL=postgres://refood@127.0.0.1:54329/postgres pnpm check
"$PGBIN/pg_ctl" -D /tmp/refood-pg stop && rm -rf /tmp/refood-pg
```

To run only the end-to-end suite, use `pnpm vitest run apps/api/test/e2e` with the same variable.

## The api end to end

`apps/api/test/e2e/` starts the api the way `main.ts` does, through `makeServer` in `apps/api/src/App.ts`, and talks to it over HTTP on a port the OS picks. Only these parts differ from production:

- **Settings** are given directly: the public origin is `https://refood.test`, as if behind the TLS proxy the app runs behind, and the test browser sends that origin's addresses to the real socket.
- **The model** is a scripted `LanguageModel` that translates from a small dictionary and records each call. A line it has no translation for fails the test. Chat answers, tool calls and extracted recipes are queued by each scenario.
- **The ways out to the internet** are fakes: the guarded fetcher finds only the pages a scenario names, and Silpo is an authorization server in the test process (`apps/api/test/support/FakeSilpoServer.ts`) that checks PKCE, the client and the redirect, and accepts each code once. The push services (`apps/api/test/support/FakePush.ts`) record what arrives and decrypt it as the browser would.

Everything else is the live code: the migrations run on a new, empty database, sign-in goes through OIDC discovery, keys and token exchange against an issuer running in the test process (`apps/api/test/support/FakeIssuer.ts`), and sessions, Households, invites, Recipes and the translation cache are stored in Postgres. The rest of the configuration (`DATABASE_URL`, `MODEL_API_KEY`, and `SILPO_*` where a scenario needs it) comes from a `ConfigProvider` holding only those values, so nothing from your environment leaks in.

The test browser keeps cookies, sends `Origin` the way a browser does (on every request that is not a plain `GET`), and follows redirects by hand, refusing any host but the app and the test issuer, so the suite never leaves localhost.

The scenarios in `api.test.ts`:

1. `/health` answers.
2. Signing in: `/api/auth/me` is refused, then the whole redirect through the issuer sets the session cookie and `/api/auth/me` returns the Member. A replayed callback is refused, and signing out ends the session.
3. A Member creates a Household and an invite. A second Member opens the link, signs in on the way, sees the confirm page (no JavaScript), joins by posting it, and both see the Household. The invite cannot be used again.
4. A Recipe's life: create, list and search, read, revise, a stale revision answered with `409`, history, diff, restore, delete and undelete.
5. Translation: the first read in Ukrainian calls the model once, the second comes from the cache, and after eviction the model is asked again.
6. Isolation: a Member of another Household gets `404` for that Household's Recipe and its translations, and nothing reaches the model.
7. CSRF: a write without the app's `Origin`, or with another one, is refused and changes nothing, the invite form included.
8. Graceful shutdown: with a translation held inside the model, closing the server stops new connections, lets that request finish, and then closes the database pool.

The files beside it cover one feature each:

- `chat.test.ts`: a turn that saves a Recipe and its Undo; a deletion that waits for a tap once a Recipe's text was read, in later turns too; sharing a thread; Ask Chef about the step on screen.
- `turns.test.ts`: a turn that goes on without its browser; who may follow and stop it; a message sent twice; the Member's share of the model; deleting its chat; a tapped change whose browser went away; the api stopping mid-answer.
- `push.test.ts`: one notification per browser for an answer nobody saw, and none for one that was; another Member, a signed-out browser and an address outside the push services.
- `imports.test.ts`: a page, pasted text and a photo, each ending in a Recipe; the servings a page leaves out; links that cannot be read.
- `silpo.test.ts`: connecting, sharing and disconnecting; a callback that is replayed, forged, or opened in another session; the client metadata document; Silpo switched off.

Each of them also checks that a Member of another Household is refused.

## The web app in a browser

`apps/api/test/browser/` runs the built web app in Chromium with Playwright, against the api as the end-to-end suite assembles it (`startApp` with `served`): a new Postgres database, the test issuer and the scripted model, with the api serving `apps/web/dist` on `http://localhost` at a port per worker, where Chromium keeps the `Secure` session cookie. It lives beside the api's end-to-end support because a package imports another only by name, and its files end in `.browser.ts`, so Vitest leaves them to Playwright.

Each flow checks the screen as it goes (`layout.ts`): the page is never wider than the screen, and the control about to be pressed is on top at its middle, not under a tab bar, a sheet or a notice. `layout.browser.ts` makes sure those checks fail on such a page. It checks layout and behaviour, not pictures.

- `signIn.browser.ts`: signing in and starting a Household, at 390 and 1440 px, in English and Ukrainian.
- `chat.browser.ts`: a turn that saves a Recipe, and its Undo.
- `plan.browser.ts`: a dinner planned for a week and taken off again with Undo, the phone pass with reduced motion; and on a computer, the space between the blocks above the week and the width of its row of days.
- `importRecipe.browser.ts`: a Recipe imported from a link, to its page.
- `cooking.browser.ts`: Cooking Mode with a timer that runs out on a fake clock, and a keyboard-only pass.
- `tour.browser.ts`: every tab and a Recipe's page in all four themes and both languages, at both sizes.

CI runs it in the "Browser tests" job, beside the others, and the `pnpm check` job waits for it. To run it locally, with `REFOOD_TEST_DATABASE_URL` set:

```sh
pnpm --filter @refood/api exec playwright install chromium
pnpm --filter @refood/web build
pnpm --filter @refood/api browser:test
```

## The README demo

`apps/web/test/demo/` is the web app over a fake server holding an invented Household: Marta and Taras, seven recipes, a planned week, a shopping list, a Pantry and a chat. `pnpm readme:assets` serves it with Vite and takes the README pictures in Chromium with Playwright, one per scene in `scenes.ts`, into `docs/images/`. It runs outside `pnpm check`, since it needs a browser; `apps/web/test/demo.test.tsx` runs inside it and checks that every scene still draws its page, so a change that breaks the demo fails the gate. [Developing refood](development.md#readme-pictures) says how to take the pictures again.
