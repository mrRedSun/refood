// refood's logo: half a beet as a bowl of borshch, with sour cream and a leaf, on a dark tile.
// The app's icon files are static, so they hold this drawing outright; a test keeps them equal to it.

import { logoColors } from "../theme/tokens.ts"

/** The shapes of the mark, on a 512 square. */
export const logoShapes = {
  bowl: "M100 236H412C412 352 284 362 256 436C228 362 100 352 100 236Z",
  soup: { cx: 256, cy: 236, rx: 156, ry: 48 },
  cream: "M196 236C196 214 226 222 244 210C262 198 318 212 312 236C306 258 196 260 196 236Z",
  leaf: "M262 218C254 170 276 128 330 112C340 164 314 204 262 218Z"
} as const

const { bowl, soup, cream, leaf } = logoShapes
const ellipse = `cx="${String(soup.cx)}" cy="${String(soup.cy)}" rx="${String(soup.rx)}" ry="${String(soup.ry)}"`
const open = (viewBox: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" role="img" aria-label="refood">`

/**
 * The logo as an SVG file. `rounded` is the tile with its corners, for a favicon and the app; `full`
 * fills the square, for a maskable icon, whose mark stays inside the middle circle a launcher keeps.
 */
export const logoSvg = (tile: "rounded" | "full"): string =>
  `${open("0 0 512 512")}<rect width="512" height="512"${tile === "rounded" ? ' rx="112"' : ""} fill="${logoColors.tile}"/><path d="${bowl}" fill="${logoColors.bowl}"/><ellipse ${ellipse} fill="${logoColors.soup}"/><path d="${cream}" fill="${logoColors.cream}"/><path d="${leaf}" fill="${logoColors.leaf}"/></svg>\n`

/**
 * The notification badge: the mark in one colour, with no tile, since a phone keeps only its shape.
 * The rim of the soup, the cream and a gap around the leaf are cut out, so the bowl, the cream and the
 * leaf still read apart.
 */
export const badgeSvg = (): string =>
  `${open("76 94 360 360")}<defs><mask id="cut" maskUnits="userSpaceOnUse" x="0" y="0" width="512" height="512"><rect width="512" height="512" fill="white"/><ellipse ${ellipse} fill="none" stroke="black" stroke-width="16"/><path d="${cream}" fill="black"/><path d="${leaf}" fill="black" stroke="black" stroke-width="32" stroke-linejoin="round"/></mask></defs><g fill="white"><g mask="url(#cut)"><path d="${bowl}"/><ellipse ${ellipse}/></g><path d="${leaf}"/></g></svg>\n`
