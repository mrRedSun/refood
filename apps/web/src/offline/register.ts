// The page's side of offline use: starting the service worker, and forgetting what it kept.
import { workerPath } from "./policy.ts"
import { forgetReads, type OfflineCaches } from "./worker.ts"

/**
 * Starts the worker in a production build. A browser without service workers, or one that refuses
 * this one (a private window, say), runs the app as before, online only.
 */
export const startOfflineWorker = (window: Window): void => {
  if (!("serviceWorker" in window.navigator)) return
  window.navigator.serviceWorker.register(workerPath, { scope: "/" }).catch(() => undefined)
}

/** Removes every answer the worker kept for the Member who is signing out. The app's files stay. */
export const forgetOfflineReads = async (caches: OfflineCaches | undefined): Promise<void> => {
  if (caches === undefined) return
  try {
    await forgetReads(caches)
  } catch {
    // A browser that refuses storage kept nothing either.
  }
}
