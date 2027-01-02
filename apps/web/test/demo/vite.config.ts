import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { fileURLToPath } from "node:url"
import { defineConfig } from "vite"

/**
 * The demo page of the README pictures: the web app from apps/web/src over a fake server, with its
 * own pictures and no offline worker. Relative addresses, so the built page works from any folder.
 */
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  publicDir: fileURLToPath(new URL("public", import.meta.url)),
  plugins: [react(), tailwindcss()],
  build: { outDir: fileURLToPath(new URL("dist", import.meta.url)), emptyOutDir: true }
})
