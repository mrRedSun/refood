// @ts-check
import comments from "@eslint-community/eslint-plugin-eslint-comments/configs"
import js from "@eslint/js"
import { defineConfig, globalIgnores } from "eslint/config"
import tseslint from "typescript-eslint"

/**
 * The import matrix from docs/ARCHITECTURE.md: which workspace packages each package may import.
 * Changing it means changing that table in the same pull request.
 */
const importMatrix = {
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

const importMatrixConfigs = Object.entries(importMatrix).map(([dir, allowed]) => ({
  name: `refood/import-matrix/${dir}`,
  files: [`${dir}/**/*.ts`, `${dir}/**/*.tsx`],
  rules: {
    "@typescript-eslint/no-restricted-imports": [
      "error",
      {
        patterns: [
          {
            group: ["@refood/*", ...allowed.map((name) => `!@refood/${name}`)],
            message: `${dir} may import only ${allowed.length > 0 ? allowed.map((name) => `@refood/${name}`).join(", ") : "no workspace package"} (docs/ARCHITECTURE.md, import matrix).`
          },
          {
            regex: "^(\\.\\./)+(packages|apps)/|^@refood/[^/]+/",
            message: "Import another package by its name and public entry point, never by path or subpath."
          }
        ]
      }
    ]
  }
}))

const runnerNames = "/^run(Promise|PromiseExit|Sync|SyncExit|Fork|Callback)(With)?$|^runMain$/"
const runAtTheEdge =
  "Run Effects only at an app's entry point (apps/*/src/main.ts) or in tests. Return the Effect instead."

export default defineConfig(
  globalIgnores(["**/node_modules/", "**/dist/", "**/coverage/"]),
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  comments.recommended,
  {
    name: "refood/base",
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname
      }
    },
    linterOptions: {
      reportUnusedDisableDirectives: "error"
    },
    rules: {
      "@eslint-community/eslint-comments/require-description": "error",
      "@typescript-eslint/consistent-type-assertions": ["error", { assertionStyle: "never" }],
      "@typescript-eslint/strict-boolean-expressions": "error",
      "@typescript-eslint/switch-exhaustiveness-check": [
        "error",
        { requireDefaultForNonUnion: true, allowDefaultCaseForExhaustiveSwitch: false }
      ],
      "no-param-reassign": ["error", { props: true }],
      "prefer-const": "error",
      "require-yield": "off"
    }
  },
  ...importMatrixConfigs,
  {
    name: "refood/run-at-the-edge",
    files: ["packages/**/*.ts", "packages/**/*.tsx", "apps/**/*.ts", "apps/**/*.tsx"],
    ignores: ["apps/*/src/main.ts", "apps/*/src/main.tsx", "**/test/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: `MemberExpression[property.name=${runnerNames}]`, message: runAtTheEdge },
        { selector: `ImportSpecifier[imported.name=${runnerNames}]`, message: runAtTheEdge },
        { selector: `ObjectPattern > Property[key.name=${runnerNames}]`, message: runAtTheEdge }
      ]
    }
  },
  {
    name: "refood/plain-javascript",
    files: ["**/*.mjs", "**/*.js"],
    extends: [tseslint.configs.disableTypeChecked]
  }
)
