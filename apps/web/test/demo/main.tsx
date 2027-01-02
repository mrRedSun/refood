import { createMemoryHistory } from "@tanstack/react-router"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { App } from "../../src/app/App.tsx"
import { createAppRouter } from "../../src/app/router.tsx"
import { weekOf } from "../../src/features/plan/model/week.ts"
import { applyTheme } from "../../src/preferences/Preferences.tsx"
import { serializePreferences } from "../../src/preferences/preferences.ts"
import "../../src/styles.css"
import { memoryStore } from "../harness.tsx"
import { demoRun } from "./api.ts"
import { scenes } from "./scenes.ts"

// The web app over the demo's fake server, for the README pictures (`pnpm readme:assets`). The scene
// is named by `?scene=` or `#scene`, the first one otherwise. Nothing it shows is anybody's data.
const named = new URLSearchParams(window.location.search).get("scene") ?? window.location.hash.slice(1)
const scene = scenes.find((candidate) => candidate.name === named) ?? scenes[0]
const root = document.getElementById("root")

if (scene !== undefined && root !== null) {
  const week = weekOf(new Date())
  applyTheme(scene.theme)
  createRoot(root).render(
    <StrictMode>
      <App
        run={demoRun(week, scene.locale)}
        router={createAppRouter(createMemoryHistory({ initialEntries: [scene.path] }))}
        store={memoryStore(serializePreferences({ theme: scene.theme, locale: scene.locale })).store}
      />
    </StrictMode>
  )
}
