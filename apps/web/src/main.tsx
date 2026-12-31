import { createBrowserHistory } from "@tanstack/react-router"
import { Layer, ManagedRuntime } from "effect"
import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import type { Run } from "./api/Run.tsx"
import { WebApi } from "./api/WebApi.ts"
import { App } from "./app/App.tsx"
import { createAppRouter } from "./app/router.tsx"
import { unservedKitchen } from "./features/unserved.ts"
import { applyTheme, localPreferenceStore } from "./preferences/Preferences.tsx"
import { parseStoredPreferences, resolveTheme } from "./preferences/preferences.ts"
import "./styles.css"

// The one runtime of the web app. Every Effect a view starts runs here, through `Run`.
const runtime = ManagedRuntime.make(Layer.merge(WebApi.live(window.location.origin), unservedKitchen))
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
