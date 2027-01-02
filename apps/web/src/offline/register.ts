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

/**
 * What a Member leaves in this device's storage: unfinished cooking (`refood.cooking.*`), timers of
 * meals being finished (`refood.finishing.*`), the MealPrep being cooked (`refood.mealPrep.*`),
 * which timers the server was told of (`refood.timers.*`) and ticks waiting to be sent. The device's own choices (theme, language, the install answer) stay.
 */
const memberKeys = ["refood.cooking.", "refood.finishing.", "refood.mealPrep.", "refood.shopping.", "refood.timers."]

/** Removes the Member's keys from `storage`, for signing out. */
export const forgetStoredMember = (storage: () => Storage): void => {
  try {
    const store = storage()
    const keys = Array.from({ length: store.length }, (_, index) => store.key(index) ?? "")
    for (const key of keys) if (memberKeys.some((prefix) => key.startsWith(prefix))) store.removeItem(key)
  } catch {
    // A browser that refuses storage kept nothing either.
  }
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
