import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

/** Where `pnpm --filter @refood/api start` listens in development; override with REFOOD_API_URL. */
const apiTarget = process.env["REFOOD_API_URL"] ?? "http://localhost:3000"

/**
 * The paths apps/api answers: the HttpApi contract (`/health`, `/auth`, `/households`, `/api`,
 * `/recipes`) and the
 * pages it renders itself (`/auth/sign-in`, `/auth/callback`, `/invite/:token`). Everything else is
 * the web app. The proxy keeps the Host header, so cookies stay on the dev server's origin.
 */
const apiPaths = ["/health", "/auth", "/households", "/invite", "/api"]

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      ...Object.fromEntries(apiPaths.map((path) => [path, { target: apiTarget, changeOrigin: false }])),
      // `/recipes` is both the api's Recipe list and the app's tab: a page load gets the app.
      "/recipes": {
        target: apiTarget,
        changeOrigin: false,
        bypass: (request) => (request.headers.accept?.includes("text/html") === true ? "/index.html" : undefined)
      }
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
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
