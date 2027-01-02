import { defineConfig } from "@playwright/test"

/** The demo page's address while the pictures are taken. A port of its own, so a running app is left alone. */
export const demoPort = 4179

/**
 * `pnpm readme:assets`: starts the demo page (vite.config.ts beside this file) and takes the README
 * pictures of it with Chromium (capture.ts). Playwright downloads Chromium on the first
 * `pnpm --filter @refood/web exec playwright install chromium`.
 */
export default defineConfig({
  testDir: ".",
  testMatch: "capture.ts",
  outputDir: "../../test-results/readme",
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  timeout: 120_000,
  use: { baseURL: `http://localhost:${String(demoPort)}`, browserName: "chromium", reducedMotion: "reduce" },
  webServer: {
    command: `pnpm exec vite --config test/demo/vite.config.ts --port ${String(demoPort)} --strictPort`,
    cwd: "../..",
    url: `http://localhost:${String(demoPort)}`,
    reuseExistingServer: false,
    timeout: 120_000
  }
})
