import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { createHash } from "node:crypto"
import { readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { build, defineConfig, type Plugin } from "vite"
import { serverPaths } from "./src/offline/policy.ts"

/**
 * Where `pnpm --filter @refood/api start` listens in development; override with REFOOD_API_URL. The
 * dev server sends it the paths it answers (`serverPaths`); everything else is the web app.
 */
const apiTarget = process.env["REFOOD_API_URL"] ?? "http://localhost:3000"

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

/**
 * Builds `src/offline/sw.ts` into `/sw.js` after the app, as one classic script, and tells it the
 * release: every file the build wrote and the public directory holds, and a version made from their
 * contents and the page's. A release that changes any of them changes the worker, so browsers
 * install it; the version names its cache.
 */
const offlineWorker = (): Plugin => {
  let publicDir = ""
  let root = ""
  return {
    name: "refood:offline",
    apply: "build",
    configResolved: (config) => {
      publicDir = config.publicDir
      root = config.root
    },
    generateBundle: async function (_options, bundle) {
      const contents = new Map<string, string | Uint8Array>()
      for (const file of Object.values(bundle)) {
        if (!file.fileName.endsWith(".html") && !file.fileName.endsWith(".map")) {
          contents.set(`/${file.fileName}`, file.type === "chunk" ? file.code : file.source)
        }
      }
      for (const name of publicDir === "" ? [] : readdirSync(publicDir)) {
        contents.set(`/${name}`, readFileSync(`${publicDir}/${name}`))
      }
      const files = [...contents.keys()].toSorted()
      const hash = createHash("sha256").update(readFileSync(`${root}/index.html`))
      for (const path of files) hash.update(path).update(contents.get(path) ?? "")
      const version = hash.digest("hex").slice(0, 12)
      const result = await build({
        configFile: false,
        publicDir: false,
        logLevel: "error",
        define: { __REFOOD_RELEASE__: JSON.stringify({ version, files }) },
        build: {
          write: false,
          emptyOutDir: false,
          minify: true,
          lib: {
            entry: fileURLToPath(new URL("./src/offline/sw.ts", import.meta.url)),
            formats: ["iife"],
            name: "refoodOffline",
            fileName: () => "sw.js"
          }
        }
      })
      const outputs = Array.isArray(result) ? result : "output" in result ? [result] : []
      const worker = outputs.flatMap(({ output }) => output).find((file) => file.type === "chunk")
      if (worker === undefined) throw new Error("The offline worker did not build.")
      this.emitFile({ type: "asset", fileName: "sw.js", source: worker.code })
    }
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadFonts(), offlineWorker()],
  server: {
    // The proxy keeps the Host header, so cookies stay on the dev server's origin.
    proxy: Object.fromEntries(serverPaths.map((path) => [path, { target: apiTarget, changeOrigin: false }]))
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
