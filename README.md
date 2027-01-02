# refood

An AI-native, bilingual (English and Ukrainian) app for meal prep, recipes and grocery shopping at Silpo, built as an [Effect](https://effect.website) TypeScript monorepo.

> Status: early development. The workspace, checks and CI are in place; each package is a placeholder until its ticket builds it.

## Planned features

- Recipes and weekly meal plans for a household, in English and Ukrainian.
- An agent that edits recipes and plans, with one-tap undo of each turn.
- Shopping through a Member's own Silpo MCP connection (`mcp.silpo.ua/mcp`), whose cart they can share with the household. The agent cannot check out or place orders.
- Guided cooking mode.
- Light, Dark, Pretty Pink and Midnight Pink themes.
- Sign-in through Authelia (OIDC), and an MCP server protected by OAuth 2.1 that is backed by Authelia.
- `kimi-k3.2-flash` through OpenCode Go as the default model. It reads pictures and video.

## Layout

| Path | Responsibility |
| --- | --- |
| `packages/domain` | Domain types and rules |
| `packages/db` | Persistence |
| `packages/silpo` | Silpo MCP client |
| `packages/importer` | Recipe import |
| `packages/mcp-server` | MCP server |
| `packages/agent` | Agent and its tools |
| `packages/ui` | Shared interface components |
| `apps/api` | HTTP API |
| `apps/bot` | Telegram bot (long polling; `GET /healthz` on `HEALTH_PORT`) |
| `apps/web` | Web app |

## Development

Node 24 and pnpm 12, both pinned in `package.json` (`.nvmrc` holds the Node major; `pnpm install` refuses another Node).

The importer's tests also need `ffmpeg` and `ffprobe` on `PATH`. Video import limits, its sandbox and the opt-in probe are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#packagesimporter).

```sh
pnpm install
pnpm check       # format, workspace layout, lint, typecheck and tests: the gate CI runs, in parallel
pnpm format      # rewrite formatting
pnpm --filter @refood/api start   # needs Postgres and the settings in .env.example
pnpm --filter @refood/bot start   # needs Postgres, a bot token and the settings in .env.example
pnpm --filter @refood/ui dev   # the design prototype: four tabs, four themes, uk/en
pnpm --filter @refood/web dev   # the web app on Vite, proxying api routes to localhost:3000
pnpm --filter @refood/web build # static files in apps/web/dist
```

The api serves the MCP tools at `/mcp` (see `docs/ARCHITECTURE.md`, `packages/mcp-server`). Import and the Food.com reference answer "not available" there until their providers are wired in; Silpo and recipe translation use the same clients as the app.

For the web app in development, start the api with `PUBLIC_URL=http://localhost:5173` (Vite's address), so its `Origin` check accepts the app's writes and Authelia's redirect comes back through the proxy. `REFOOD_API_URL` points the proxy at an api elsewhere.

Packages export their TypeScript sources directly, and Node runs the apps without a build step. `pnpm typecheck` is `tsc --build` over every package (declarations go to gitignored `.tsbuild/` folders).

The import matrix in `scripts/import-matrix.ts` says which workspace packages each package may import. ESLint checks source imports against it, and `pnpm check:workspace` checks each `package.json` and `tsconfig.json`: a new package must be added to the matrix and referenced from the root `tsconfig.json`.

Container images hold one app and the packages it imports: `docker build --build-arg APP=api .` (or `APP=bot`). The api image also carries the built web app, and both carry the pinned media tools. Pushes to `main` publish them to GHCR; [`docs/deploy.md`](docs/deploy.md) runs them with Docker Compose.

The gate files (CI, checks, workspace config, `Dockerfile`, `scripts/`, agent rules) have the owner as code owner (`.github/CODEOWNERS`).

## Images

The api keeps uploaded and found photos under `REFOOD_MEDIA_DIR` (default `/data/media`), one directory per Household. Each is re-encoded to WebP without metadata, and served only to Members of the Household that owns it. In a container, mount a persistent volume there (`-v refood-media:/data/media`), or the images are lost when the container is replaced. Back it up together with the database, which records who owns each file.

A new photo can be uploaded, fetched from a pasted link, or found on Wikimedia Commons, Openverse and Pixabay (CC0, public domain, CC BY, CC BY-SA and the Pixabay license only). Wikipedia and TheMealDB are asked too, but only lead to Commons files. TheMealDB is skipped without `THEMEALDB_API_KEY`, and Pixabay without `PIXABAY_API_KEY`. The sources limit unidentified callers tightly: see [Photo sources](docs/deploy.md#photo-sources).

## MCP access

`apps/api` is the OAuth 2.1 authorization server for `/mcp` and signs Members in through Authelia ([ADR 0003](docs/adr/0003-authelia-backed-mcp-oauth-broker.md)). A client starts from `/.well-known/oauth-protected-resource/mcp`, identifies itself with a metadata document URL or registers at `/oauth/register`, and uses PKCE S256. Members manage personal tokens and connected clients under `/mcp-access`. Set `TRUST_PROXY=true` behind Traefik so rate limits apply per caller.

## Documentation

- [Glossary](GLOSSARY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Architecture decisions](docs/adr/)
- [Deploying](docs/deploy.md)
