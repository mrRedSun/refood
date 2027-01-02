import { createBrowserHistory } from "@tanstack/react-router"
import { Layer, ManagedRuntime } from "effect"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { Run } from "./api/Run.tsx"
import { WebApi } from "./api/WebApi.ts"
import { App } from "./app/App.tsx"
import { createAppRouter } from "./app/router.tsx"
import { ChefApi } from "./features/cooking/api/ChefApi.ts"
import { createInstallStore } from "./features/install/store.ts"
import { browserPushDevice } from "./features/notifications/device.ts"
import { buildOf } from "./features/whatsNew/build.ts"
import { RecipeApi } from "./features/recipes/api/RecipeApi.ts"
import { startOfflineWorker } from "./offline/register.ts"
import { applyTheme, localPreferenceStore } from "./preferences/Preferences.tsx"
import { backgroundIn, parseStoredPreferences, resolveTheme } from "./preferences/preferences.ts"
import "./styles.css"

// The one runtime of the web app. Every Effect a view starts runs here, through `Run`.
const origin = window.location.origin
const runtime = ManagedRuntime.make(Layer.mergeAll(WebApi.live(origin), RecipeApi.live(origin), ChefApi.live(origin)))
const run: Run = (effect, options) => runtime.runPromiseExit(effect, options)

// Listens from here on, so a browser that offers to install before the app renders is heard.
const install = createInstallStore(window, {
  now: Date.now,
  standalone: () => typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches
})

// Read before any later chunk adds tags of its own.
const build = {
  id: buildOf(document),
  reload: () => {
    window.location.reload()
  }
}

// The stored theme and its picture go on the page before the first render, so they never flash the default.
const stored = parseStoredPreferences(localPreferenceStore.read())
const startTheme = resolveTheme(
  stored.theme,
  typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches
)
applyTheme(startTheme, backgroundIn(stored, startTheme))

const root = document.getElementById("root")
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App
        run={run}
        router={createAppRouter(createBrowserHistory())}
        install={install}
        build={build}
        push={browserPushDevice(window)}
      />
    </StrictMode>
  )
}

// Only a built app has a worker: the development server serves its modules fresh.
if (import.meta.env.PROD) startOfflineWorker(window)

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) void runtime.dispose()
})
