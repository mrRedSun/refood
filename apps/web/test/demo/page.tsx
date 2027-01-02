import { createMemoryHistory } from "@tanstack/react-router"
import { App } from "../../src/app/App.tsx"
import { createAppRouter } from "../../src/app/router.tsx"
import { weekOf } from "../../src/features/plan/model/week.ts"
import { serializePreferences } from "../../src/preferences/preferences.ts"
import { memoryStore } from "../harness.tsx"
import { demoRun } from "./api.ts"
import type { Scene } from "./scenes.ts"

/**
 * The app on one scene's page, over the demo's fake server. The browser and demo.test.tsx both draw
 * this. No StrictMode: its second run of each effect, in the development server the pictures are taken
 * from, leaves a chat opened by its address on "Loading". A built app runs them once.
 */
export const demoPage = (scene: Scene) => (
  <App
    run={demoRun(weekOf(new Date()), scene.locale)}
    router={createAppRouter(createMemoryHistory({ initialEntries: [scene.path] }))}
    store={
      memoryStore(
        serializePreferences({
          theme: scene.theme,
          locale: scene.locale,
          ...(scene.background === undefined ? {} : { backgrounds: { [scene.theme]: scene.background } })
        })
      ).store
    }
  />
)
