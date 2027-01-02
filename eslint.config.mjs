// @ts-check
import comments from "@eslint-community/eslint-plugin-eslint-comments/configs"
import js from "@eslint/js"
import { defineConfig, globalIgnores } from "eslint/config"
import reactHooks from "eslint-plugin-react-hooks"
import { builtinModules } from "node:module"
import tseslint from "typescript-eslint"
import { importMatrix } from "./scripts/import-matrix.ts"

/** Every TypeScript file under a directory, whatever its module flavour. */
const sources = (/** @type {string} */ dir) => [`${dir}/**/*.{ts,tsx,mts,cts}`]

const pureDomain =
  "packages/domain stays pure: no Node, platform or I/O modules. Put I/O behind a service in an outer package."

/**
 * Extra import bans for packages/domain. The declaration modules of `effect/http-api` stay
 * allowed, because the `HttpApi` contract shared by apps/api and apps/web lives in domain; the
 * modules that serve or call it do not.
 */
const domainBans = {
  paths: [
    ...builtinModules.map((name) => ({ name, message: pureDomain })),
    {
      name: "effect/http-api",
      importNames: ["HttpApiBuilder", "HttpApiClient", "HttpApiScalar", "HttpApiSwagger", "HttpApiTest"],
      message: `${pureDomain} Domain declares the HttpApi contract; serving it and calling it belong to the apps.`
    }
  ],
  patterns: [
    {
      regex:
        "^node:|^@effect/platform|^effect/(ai|chat|cli|cluster|devtools|http|net|observability|persistence|process|rpc|socket|sql|ui|workers)(/|$)",
      message: pureDomain
    }
  ]
}

/** The import matrix's patterns for one workspace directory. */
const matrixPatterns = (/** @type {string} */ dir) => {
  const allowed = importMatrix[dir] ?? []
  return [
    {
      group: ["@refood/*", ...allowed.map((name) => `!@refood/${name}`)],
      message: `${dir} may import only ${allowed.length > 0 ? allowed.map((name) => `@refood/${name}`).join(", ") : "no workspace package"} (scripts/import-matrix.ts, docs/ARCHITECTURE.md).`
    },
    {
      regex: "^(\\.\\./)+(packages|apps)/|^@refood/[^/]+/",
      message: "Import another package by its name and public entry point, never by path or subpath."
    }
  ]
}

const importMatrixConfigs = Object.keys(importMatrix).map((dir) => {
  const isDomain = dir === "packages/domain"
  return {
    name: `refood/import-matrix/${dir}`,
    files: sources(dir),
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: isDomain ? domainBans.paths : [],
          patterns: [...matrixPatterns(dir), ...(isDomain ? domainBans.patterns : [])]
        }
      ]
    }
  }
})

const viewFree =
  "A model/ folder holds the web app's rules without React or a view, so they stay easy to test and can move to packages/domain. Put the view beside the folder."

/**
 * The web app's model/ folders. This setting of the rule replaces the import matrix's for these
 * files, so it repeats the matrix's patterns.
 */
const webModelConfig = {
  name: "refood/web-model",
  files: ["apps/web/src/**/model/**/*.{ts,tsx,mts,cts}"],
  rules: {
    "@typescript-eslint/no-restricted-imports": [
      "error",
      {
        patterns: [
          ...matrixPatterns("apps/web"),
          {
            group: ["react", "react/*", "react-dom", "react-dom/*", "@tanstack/*", "motion", "motion/*"],
            message: viewFree
          },
          { regex: "\\.tsx$", message: viewFree }
        ]
      }
    ]
  }
}

const dynamicImportBans = [
  {
    selector: "ImportExpression[source.type!='Literal']",
    message: "Give dynamic import() a string literal, so the import matrix can check it."
  },
  {
    selector: "ImportExpression > Literal[value=/^(@refood\\x2F|node:|(\\.\\.\\x2F)+(packages|apps)\\x2F)/]",
    message: "Import workspace packages and Node built-ins statically, so the import matrix can check them."
  }
]

const runnerNames = "/^run(Promise|PromiseExit|Sync|SyncExit|Fork|Callback)(With)?$|^runMain$/"
const runAtTheEdge =
  "Run Effects only at an app's entry point (apps/*/src/main.ts) or in tests. Return the Effect instead."
const runnerBans = [
  { selector: `MemberExpression[property.name=${runnerNames}]`, message: runAtTheEdge },
  { selector: `MemberExpression[computed=true][property.value=${runnerNames}]`, message: runAtTheEdge },
  { selector: `ImportSpecifier[imported.name=${runnerNames}]`, message: runAtTheEdge },
  { selector: `ObjectPattern > Property[key.name=${runnerNames}]`, message: runAtTheEdge }
]

/** Rules that carry the architecture. No comment may switch them off. */
const gateRules = [
  "@typescript-eslint/no-restricted-imports",
  "no-restricted-imports",
  "no-restricted-syntax",
  "no-restricted-globals",
  "@eslint-community/eslint-comments/*"
]

export default defineConfig(
  globalIgnores(["**/node_modules/", "**/dist/", "**/coverage/", "**/.tsbuild/"]),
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
      "@eslint-community/eslint-comments/no-restricted-disable": ["error", ...gateRules],
      // Disable comments only: no inline `/* eslint some-rule: off */` configuration.
      "@eslint-community/eslint-comments/no-use": [
        "error",
        { allow: ["eslint-disable", "eslint-disable-line", "eslint-disable-next-line", "eslint-enable"] }
      ],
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
  webModelConfig,
  {
    name: "refood/react",
    // Hooks also live in .ts files (useSpring, useLatest), so React packages are checked whole.
    files: ["**/*.tsx", ...sources("packages/ui"), ...sources("apps/web")],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: {
      parserOptions: {
        ecmaFeatures: { jsx: true }
      }
    }
  },
  {
    name: "refood/static-workspace-imports",
    files: [...sources("packages"), ...sources("apps")],
    rules: {
      "no-restricted-syntax": ["error", ...dynamicImportBans]
    }
  },
  {
    name: "refood/run-at-the-edge",
    files: [...sources("packages"), ...sources("apps")],
    // packages/importer/src/probe.ts is a developer's command line entry point, not imported by any app.
    ignores: [
      "apps/*/src/main.{ts,tsx,mts,cts}",
      "packages/importer/src/probe.ts",
      "{packages,apps}/*/test/**",
      "**/*.test.{ts,tsx,mts,cts}"
    ],
    rules: {
      // Repeats the dynamic import bans, because this no-restricted-syntax replaces the one above for these files.
      "no-restricted-syntax": ["error", ...dynamicImportBans, ...runnerBans]
    }
  },
  {
    name: "refood/pure-domain",
    files: sources("packages/domain"),
    rules: {
      "no-restricted-globals": [
        "error",
        ...["process", "Buffer", "global", "require", "module", "__dirname", "__filename", "setImmediate"].map(
          (name) => ({ name, message: pureDomain })
        )
      ]
    }
  },
  {
    name: "refood/plain-javascript",
    files: ["**/*.mjs", "**/*.js"],
    extends: [tseslint.configs.disableTypeChecked]
  }
)
