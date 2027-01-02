import { themeNames } from "@refood/ui"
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
// `?theme=` shows the scene in another theme, for pictures of a change in every theme.
const params = new URLSearchParams(window.location.search)
const named = params.get("scene") ?? window.location.hash.slice(1)
const found = scenes.find((candidate) => candidate.name === named) ?? scenes[0]
const theme = themeNames.find((name) => name === params.get("theme"))
const scene = found === undefined || theme === undefined ? found : { ...found, theme }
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
