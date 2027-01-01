import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

/** Where `pnpm --filter @refood/api start` listens in development; override with REFOOD_API_URL. */
const apiTarget = process.env["REFOOD_API_URL"] ?? "http://localhost:3000"

/**
 * The paths apps/api answers: the HttpApi contract (`/api/*`, `/health`, `/media/*`) and the pages
 * and protocol endpoints it serves itself (`/auth/*`, `/invite/*`, `/telegram/*`, `/silpo/*`,
 * `/oauth/*`, `/mcp`, `/.well-known/*`, `/privacy`, `/terms`). Everything else is the web app, so no tab's
 * path may start with one of these. The proxy keeps the Host header, so cookies stay on the dev
 * server's origin.
 */
const apiPaths = [
  "/api",
  "/health",
  "/media",
  "/auth",
  "/invite",
  "/telegram",
  "/silpo",
  "/oauth",
  "/mcp",
  "/.well-known",
  "/privacy",
  "/terms"
]

/** The faces every screen draws first: running text, in both of the app's scripts. */
const preloadedFonts = ["golos-text-latin.woff2", "golos-text-cyrillic.woff2"]

/**
 * Asks for those files along with the page instead of after the stylesheet. Their names carry a
 * content hash, so the links are written from the built bundle; the dev server has none.
 */
const preloadFonts = (): Plugin => ({
  name: "refood:preload-fonts",
  transformIndexHtml: {
    order: "post",
    handler: (_html, { bundle }) => {
      if (bundle === undefined) return []
      const assets = Object.values(bundle).filter((file) => file.type === "asset")
      return preloadedFonts.map((font) => {
        const asset = assets.find((file) => file.names.includes(font))
        if (asset === undefined) throw new Error(`The build has no ${font} to preload.`)
        return {
          tag: "link",
          // A font is fetched in CORS mode, so without `crossorigin` the preload would not be used.
          attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: true, href: `/${asset.fileName}` },
          injectTo: "head"
        }
      })
    }
  }
})

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadFonts()],
  server: {
    proxy: Object.fromEntries(apiPaths.map((path) => [path, { target: apiTarget, changeOrigin: false }]))
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    // A font inlined as a data: address would be refused by `font-src 'self'`.
    assetsInlineLimit: (file) => (file.endsWith(".woff2") ? false : undefined),
    rolldownOptions: {
      output: {
        // Libraries change less often than the app, so they get chunks of their own that stay cached.
        codeSplitting: {
          groups: [
            { name: "effect", test: /node_modules[\\/]effect[\\/]/ },
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "router", test: /node_modules[\\/]@tanstack[\\/]/ },
            { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ }
          ]
        }
      }
    }
  }
})
