# refood

An AI-native, bilingual (English and Ukrainian) app for meal prep, recipes and grocery shopping at Silpo, built as an [Effect](https://effect.website) TypeScript monorepo.

> Status: early development. The workspace, checks and CI are in place; each package is a placeholder until its ticket builds it.

## Planned features

- Recipes and weekly meal plans for a household, in English and Ukrainian.
- An agent that edits recipes and plans, with one-tap undo of each turn.
- Shopping through a Member's own Silpo MCP connection (`mcp.silpo.ua/mcp`), whose cart they can share with the household. The agent cannot check out or place orders.
- Guided cooking mode.
- Light, Dark and Pretty Pink themes.
- Sign-in through Authelia (OIDC), and an MCP server protected by OAuth 2.1 that is backed by Authelia.
- `glm-5.3-flash` through OpenCode Go as the default multimodal model.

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
| `apps/bot` | Chat bot |
| `apps/web` | Web app |

## Development

Node 24 and pnpm 12, both pinned in `package.json` (`.nvmrc` holds the Node major; `pnpm install` refuses another Node).

The importer's tests also need `ffmpeg` and `ffprobe` on `PATH`. Video import limits, its sandbox and the opt-in probe are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#packagesimporter).

```sh
pnpm install
pnpm check       # format, workspace layout, lint, typecheck and tests: the same gate CI runs
pnpm format      # rewrite formatting
pnpm --filter @refood/api start   # needs Postgres and the settings in .env.example
pnpm --filter @refood/ui dev   # the design prototype: four tabs, three themes, uk/en
pnpm --filter @refood/web dev   # the web app on Vite, proxying api routes to localhost:3000
pnpm --filter @refood/web build # static files in apps/web/dist
```

For the web app in development, start the api with `PUBLIC_URL=http://localhost:5173` (Vite's address), so its `Origin` check accepts the app's writes and Authelia's redirect comes back through the proxy. `REFOOD_API_URL` points the proxy at an api elsewhere.

Packages export their TypeScript sources directly, and Node runs the apps without a build step. `pnpm typecheck` is `tsc --build` over every package (declarations go to gitignored `.tsbuild/` folders).

The import matrix in `scripts/import-matrix.ts` says which workspace packages each package may import. ESLint checks source imports against it, and `pnpm check:workspace` checks each `package.json` and `tsconfig.json`: a new package must be added to the matrix and referenced from the root `tsconfig.json`.

Container images hold one app and the packages it imports: `docker build --build-arg APP=api .` (or `APP=bot`). The api image also carries the built web app, and both carry the pinned media tools. Pushes to `main` publish them to GHCR; [`docs/deploy.md`](docs/deploy.md) runs them with Docker Compose.

The gate files (CI, checks, workspace config, `Dockerfile`, `scripts/`, agent rules) have the owner as code owner (`.github/CODEOWNERS`).

## Documentation

- [Glossary](GLOSSARY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Architecture decisions](docs/adr/)
- [Deploying](docs/deploy.md)
