# Build a new Effect TypeScript monorepo

The API, bot, web app, agent and MCP server share one domain model, and they depend on unreliable external services (a model provider and Silpo). We build from scratch as a TypeScript monorepo on Effect, which gives one set of types from database to browser and makes failures, timeouts and dependencies explicit.

## Considered Options

- **Fork Mealie or Tandoor**: recipe features come sooner, but revisions, agent undo, household-level Silpo access and bilingual content cut across their data models, and we would carry a diverging fork.
- **Python or Go backend**: both are capable, but the web app would still be TypeScript, so domain types and validation would be written twice.
