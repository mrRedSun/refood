import { createBrowserHistory } from "@tanstack/react-router"
import { Layer, ManagedRuntime } from "effect"
import { FetchHttpClient } from "effect/http"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { Run } from "./api/Run.tsx"
import { WebApi } from "./api/WebApi.ts"
import { wholeBodyFetch } from "./api/wholeBodyFetch.ts"
import { App } from "./app/App.tsx"
import { createAppRouter } from "./app/router.tsx"
import { ChefApi } from "./features/cooking/api/ChefApi.ts"
import { RecipeApi } from "./features/recipes/api/RecipeApi.ts"
import { applyTheme, localPreferenceStore } from "./preferences/Preferences.tsx"
import { parseStoredPreferences, resolveTheme } from "./preferences/preferences.ts"
import "./styles.css"

// The one runtime of the web app. Every Effect a view starts runs here, through `Run`.
const origin = window.location.origin
const runtime = ManagedRuntime.make(
  Layer.mergeAll(
    WebApi.live(origin),
    RecipeApi.live(origin),
    ChefApi.live(origin),
    // Read from the running fiber by every request.
    Layer.succeed(FetchHttpClient.Fetch, wholeBodyFetch)
  )
)
const run: Run = (effect, options) => runtime.runPromiseExit(effect, options)

// The stored theme goes on the page before the first render, so it never flashes the default.
applyTheme(
  resolveTheme(
    parseStoredPreferences(localPreferenceStore.read()).theme,
    typeof window.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: dark)").matches
  )
)

const root = document.getElementById("root")
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <App run={run} router={createAppRouter(createBrowserHistory())} />
    </StrictMode>
  )
}

window.addEventListener("pagehide", (event) => {
  if (!event.persisted) void runtime.dispose()
})
