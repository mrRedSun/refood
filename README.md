# refood

An AI-native, bilingual (English and Ukrainian) app for meal prep, recipes and grocery shopping at Silpo, built as an [Effect](https://effect.website) TypeScript monorepo.

> Status: design stage. This repository holds the domain language and architecture decisions; there is no application code yet.

## Planned features

- Recipes and weekly meal plans for a household, in English and Ukrainian.
- An agent that edits recipes and plans, with one-tap undo of each turn.
- Shopping through a Member's own Silpo MCP connection (`mcp.silpo.ua/mcp`), whose cart they can share with the household. The agent cannot check out or place orders.
- Guided cooking mode.
- Light, Dark and Pretty Pink themes.
- Sign-in through Authelia (OIDC), and an MCP server protected by OAuth 2.1 that is backed by Authelia.
- `glm-5.3-flash` through OpenCode Go as the default multimodal model.

## Planned layout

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

## Documentation

- [Glossary](GLOSSARY.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Architecture decisions](docs/adr/)
