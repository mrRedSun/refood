import { defineConfig } from "@playwright/test"

/**
 * `pnpm browser:test`: the built web app in Chromium, served by the assembled api over a fresh
 * Postgres database, with the scripted model (fixtures.ts). It needs `REFOOD_TEST_DATABASE_URL`,
 * the web app built into apps/web/dist, and Chromium, which Playwright downloads with
 * `pnpm --filter @refood/api exec playwright install chromium`.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "**/*.browser.ts",
  outputDir: "../../test-results/browser",
  fullyParallel: true,
  forbidOnly: process.env["CI"] !== undefined,
  retries: 0,
  reporter: process.env["CI"] === undefined ? "list" : [["list"], ["github"]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: { browserName: "chromium", trace: "retain-on-failure" }
})
