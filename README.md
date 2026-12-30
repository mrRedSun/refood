# refood

An AI-native, bilingual (English and Ukrainian) app for meal prep, recipes and grocery shopping at Silpo, built as an [Effect](https://effect.website) TypeScript monorepo.

> Status: early development. The workspace, checks and CI are in place; each package is a placeholder until its ticket builds it.

## Planned features

- Recipes and weekly meal plans for a household, in English and Ukrainian.
- An agent that edits recipes and plans, with one-tap undo of each turn.
- Shopping through each household's own Silpo MCP connection (`mcp.silpo.ua/mcp`). The agent cannot check out or place orders.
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

Node 24 and pnpm 12, both pinned in `package.json` (`.nvmrc` holds the Node major).

```sh
pnpm install
pnpm check       # format, lint, typecheck and tests: the same gate CI runs
pnpm format      # rewrite formatting
pnpm --filter @refood/api start
```

Packages export their TypeScript sources directly, and Node runs the apps without a build step. Container images: `docker build --build-arg APP=api .` (or `APP=bot`).

## Documentation

- [Glossary](GLOSSARY.md)
- [Architecture decisions](docs/adr/)
