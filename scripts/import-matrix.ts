/**
 * The import matrix from docs/ARCHITECTURE.md: which workspace packages each workspace directory may import.
 * This is the one copy of it. ESLint checks source imports against it, and scripts/check-workspace.ts checks
 * every package.json dependency and the TypeScript project references against it.
 * Changing it means changing that table in the same pull request.
 */
export const importMatrix: Readonly<Record<string, readonly string[]>> = {
  "packages/domain": [],
  "packages/db": ["domain"],
  "packages/silpo": ["domain"],
  "packages/importer": ["domain"],
  "packages/mcp-server": ["domain", "db", "silpo", "importer"],
  "packages/agent": ["domain", "mcp-server"],
  "packages/ui": ["domain"],
  "apps/api": ["domain", "db", "silpo", "importer", "mcp-server", "agent"],
  "apps/bot": ["domain", "db", "silpo", "importer", "mcp-server", "agent"],
  "apps/web": ["domain", "ui"]
}
