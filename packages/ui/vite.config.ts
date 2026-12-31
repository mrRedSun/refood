import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

/** The design prototype: `pnpm --filter @refood/ui dev`, or `build` then `preview`. */
export default defineConfig({
  root: "playground",
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: "../dist",
    emptyOutDir: true
  }
})
