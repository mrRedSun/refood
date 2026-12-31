import { defineConfig } from "vitest/config"

export default defineConfig({
  test: {
    // scripts/check-workspace.ts fails on a test file outside src/ or test/, so none is skipped silently.
    include: ["{packages,apps}/*/{src,test}/**/*.{test,spec}.{ts,tsx,mts,cts}"],
    // Lets packages/ui read its Tailwind entry as text (`?raw`) to check it against the theme tokens.
    css: { include: [/packages\/ui\/src\/styles\.css/] }
  }
})
