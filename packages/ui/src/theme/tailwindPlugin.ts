import plugin from "tailwindcss/plugin"
import { themeRules } from "./stylesheet.ts"

/**
 * Writes the theme variables into the stylesheet Tailwind builds; `styles.css` loads it with
 * `@plugin`. They ship in the CSS file because the api's Content-Security-Policy (`style-src 'self'`)
 * blocks inline `<style>` elements.
 */
export default plugin((api) => {
  for (const { selector, declarations } of themeRules()) {
    api.addBase({ [selector]: Object.fromEntries(declarations) })
  }
})
