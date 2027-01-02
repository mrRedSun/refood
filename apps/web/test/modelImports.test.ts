import { ESLint } from "eslint"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// The web app's model/ folders keep their rules free of React and views (eslint.config.mjs).

const root = join(import.meta.dirname, "..", "..", "..")
const eslint = new ESLint({ cwd: root })
const inModel = join(root, "apps/web/src/features/plan/model/shopping.ts")
const outside = join(root, "apps/web/src/features/plan/SilpoPanel.tsx")

/** The messages of the import rule for `code`, linted as if it were the file at `filePath`. */
const banned = async (code: string, filePath: string): Promise<readonly string[]> => {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === "@typescript-eslint/no-restricted-imports")
    .map((message) => message.message)
}

describe("a model/ folder of the web app", () => {
  it("may not import React, a view library or a view", async () => {
    for (const source of [
      "react",
      "react-dom/client",
      "@tanstack/react-virtual",
      "motion/react",
      "../SilpoPanel.tsx"
    ]) {
      expect(await banned(`import "${source}"\n`, inModel), source).toHaveLength(1)
    }
  }, 60_000)

  it("still keeps to the import matrix", async () => {
    expect(await banned(`import "@refood/db"\n`, inModel)).toHaveLength(1)
    expect(await banned(`import "@refood/domain/src/Ids.ts"\n`, inModel)).toHaveLength(1)
    expect(await banned(`import "@refood/domain"\nimport "effect"\nimport "./week.ts"\n`, inModel)).toEqual([])
  }, 60_000)

  it("leaves the views beside it alone", async () => {
    expect(await banned(`import "react"\n`, outside)).toEqual([])
  }, 60_000)
})
