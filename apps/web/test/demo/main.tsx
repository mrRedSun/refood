import { themeNames } from "@refood/ui"
import { createRoot } from "react-dom/client"
import { applyTheme } from "../../src/preferences/Preferences.tsx"
import "../../src/styles.css"
import { demoPage } from "./page.tsx"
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
  applyTheme(scene.theme)
  createRoot(root).render(demoPage(scene))
}
