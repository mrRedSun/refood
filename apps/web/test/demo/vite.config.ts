import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { fileURLToPath } from "node:url"
import { readFileSync } from "node:fs"
import { defineConfig, type Plugin } from "vite"
import { photoIds } from "./photos.ts"

const photos = fileURLToPath(new URL("public/photos/", import.meta.url))

/** Serves each demo picture at /media/<id> and /media/<id>/thumbnail, where chat cards look for them. */
const media = (): Plugin => ({
  name: "refood:demo-media",
  configureServer: (server) => {
    server.middlewares.use((request, response, next) => {
      const id = /^\/media\/([0-9a-f-]+)(?:\/thumbnail)?$/u.exec(request.url ?? "")?.[1]
      const name = Object.entries(photoIds).find(([, photoId]) => photoId === id)?.[0]
      if (name === undefined) {
        next()
        return
      }
      response.setHeader("Content-Type", "image/jpeg")
      response.end(readFileSync(`${photos}${name}.jpg`))
    })
  }
})

/**
 * The demo page of the README pictures: the web app from apps/web/src over a fake server, with its
 * own pictures and no offline worker. Relative addresses, so the built page works from any folder.
 */
export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  base: "./",
  publicDir: fileURLToPath(new URL("public", import.meta.url)),
  plugins: [react(), tailwindcss(), media()],
  build: { outDir: fileURLToPath(new URL("dist", import.meta.url)), emptyOutDir: true }
})
