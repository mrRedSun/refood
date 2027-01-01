import { createContext, use, useSyncExternalStore } from "react"
import { noInstall, type Install, type InstallStore } from "./store.ts"

const InstallContext = createContext<InstallStore>(noInstall)

export const InstallProvider = InstallContext.Provider

export const useInstall = (): { readonly offer: Install } & Pick<InstallStore, "install" | "later"> => {
  const store = use(InstallContext)
  return { offer: useSyncExternalStore(store.subscribe, store.read), install: store.install, later: store.later }
}
