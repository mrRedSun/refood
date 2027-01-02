// Where an unfinished CookingSession is kept on this device. A browser that refuses storage (private
// modes, full quota) throws; the session then lives only as long as the page, which is no error.
import type { RecipeId } from "@refood/domain"
import { Option } from "effect"

const keyOf = (id: RecipeId | ""): string => `refood.cooking.${id}`

export const sessionStore = {
  read: (id: RecipeId): Option.Option<string> => {
    try {
      return Option.fromNullOr(window.localStorage.getItem(keyOf(id)))
    } catch {
      return Option.none()
    }
  },
  write: (id: RecipeId, text: string): void => {
    try {
      window.localStorage.setItem(keyOf(id), text)
    } catch {
      // Refused: see above.
    }
  },
  remove: (id: RecipeId): void => {
    try {
      window.localStorage.removeItem(keyOf(id))
    } catch {
      // Refused: see above.
    }
  },
  /** Every unfinished session on this device, for signing out. */
  forgetAll: (): void => {
    try {
      const storage = window.localStorage
      const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "")
      for (const key of keys) if (key.startsWith(keyOf(""))) storage.removeItem(key)
    } catch {
      // Refused: see above.
    }
  }
}
