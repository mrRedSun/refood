import type { Locale } from "@refood/domain"
import type { BackgroundName, ThemeName } from "@refood/ui"
import { demoIds } from "./household.ts"
import { demoRecipeId } from "./recipes.ts"

/** One README picture: the page, the window it is taken in, and the theme and language it shows. */
export interface Scene {
  /** The picture's file name in docs/images, without `.png`. */
  readonly name: string
  readonly path: string
  readonly theme: ThemeName
  /** One of the theme's other pictures; the theme's own when left out. */
  readonly background?: BackgroundName
  readonly locale: Locale
  readonly device: "laptop" | "phone"
  /** Text the page shows once it has loaded, so the picture waits for it. */
  readonly waitFor: string
}

export const scenes: readonly Scene[] = [
  { name: "plan", path: "/plan", theme: "light", locale: "en", device: "laptop", waitFor: "Red lentil curry" },
  {
    name: "chat",
    path: `/chat?thread=${demoIds.thread}`,
    theme: "light",
    locale: "en",
    device: "laptop",
    waitFor: "Here is a red lentil curry"
  },
  {
    name: "recipe",
    path: `/recipes/${demoRecipeId("buckwheat")}`,
    theme: "pink",
    locale: "en",
    device: "phone",
    waitFor: "Toast the buckwheat"
  },
  {
    name: "cooking",
    path: `/recipes/${demoRecipeId("salmon")}/cook`,
    theme: "dark",
    locale: "en",
    device: "laptop",
    waitFor: "Halve the potatoes"
  },
  { name: "recipes", path: "/recipes", theme: "light", locale: "en", device: "phone", waitFor: "Greek salad" },
  { name: "pantry-uk", path: "/pantry", theme: "pink-dark", locale: "uk", device: "phone", waitFor: "Курячий суп" },
  { name: "plan-uk", path: "/plan", theme: "dark", locale: "uk", device: "phone", waitFor: "Гречка з грибами" }
]

/** Each device's window, in CSS pixels. */
export const viewports = {
  laptop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844 }
} as const

/** The moment every picture shows: a Wednesday morning, in the middle of the demo's week. */
export const demoNow = "2027-01-13T09:30:00"
