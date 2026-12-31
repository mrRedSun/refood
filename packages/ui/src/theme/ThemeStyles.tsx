import { themeStylesheet } from "./stylesheet.ts"

const css = themeStylesheet()

/** Renders the theme variables once, near the root. Pair it with `data-theme` on `<html>`. */
export const ThemeStyles = () => <style data-refood-theme="">{css}</style>
