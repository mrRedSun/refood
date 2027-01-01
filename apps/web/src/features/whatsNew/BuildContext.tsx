import { createContext, use } from "react"

/** The build this page runs, and how to load the page again. `main.tsx` reads it from the document. */
export interface RunningBuild {
  readonly id: string
  readonly reload: () => void
}

/** A page that names no build, such as a view drawn outside the app, is never out of date. */
export const noBuild: RunningBuild = { id: "", reload: () => undefined }

const BuildContext = createContext<RunningBuild>(noBuild)

export const BuildProvider = BuildContext.Provider

export const useRunningBuild = (): RunningBuild => use(BuildContext)
