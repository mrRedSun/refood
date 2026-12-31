// A found photo may carry a plain white or black band along an edge, which shows in a card that fills
// with it. Read on a small copy of the pixels; a plain background is not a band.

/** Three bytes per pixel, row by row. */
export interface Pixels {
  readonly data: Uint8Array
  readonly width: number
  readonly height: number
}

/** The part of a picture inside its bands, in its pixels. */
export interface Window {
  readonly left: number
  readonly top: number
  readonly right: number
  readonly bottom: number
}

type Tone = "white" | "black"

const isTone = (data: Uint8Array, at: number, tone: Tone): boolean => {
  const channels = [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0]
  return tone === "white" ? Math.min(...channels) >= 240 : Math.max(...channels) <= 20
}

/** How much of a line is plain, which JPEG noise keeps short of all of it. */
const plain = 0.99

/**
 * How much of the line past a band must differ from it. A band ends along its whole length at once;
 * a dish on a plain background comes into the picture bit by bit.
 */
const abrupt = 0.75

/**
 * How many lines from one edge are a band. `share` is the part of the `index`th line from that edge
 * that has the tone, out of `lines`.
 */
const bandDepth = (lines: number, share: (index: number, tone: Tone) => number): number => {
  const tone = (["white", "black"] as const).find((candidate) => share(0, candidate) >= plain)
  if (tone === undefined) return 0
  const half = Math.floor(lines / 2)
  let depth = 1
  while (depth < half && share(depth, tone) >= plain) depth += 1
  // The line right after may be a blend of both, so the one after that is read, and cut with the rest.
  return depth < half && 1 - share(depth + 1, tone) >= abrupt ? depth + 1 : 0
}

const columnsCut = ({ data, width }: Pixels, window: Window): Window => {
  const share = (x: number, tone: Tone) => {
    let count = 0
    for (let y = window.top; y < window.bottom; y += 1) {
      if (isTone(data, (y * width + x) * 3, tone)) count += 1
    }
    return count / (window.bottom - window.top)
  }
  const span = window.right - window.left
  return {
    ...window,
    left: window.left + bandDepth(span, (index, tone) => share(window.left + index, tone)),
    right: window.right - bandDepth(span, (index, tone) => share(window.right - 1 - index, tone))
  }
}

const rowsCut = ({ data, width }: Pixels, window: Window): Window => {
  const share = (y: number, tone: Tone) => {
    let count = 0
    for (let x = window.left; x < window.right; x += 1) {
      if (isTone(data, (y * width + x) * 3, tone)) count += 1
    }
    return count / (window.right - window.left)
  }
  const span = window.bottom - window.top
  return {
    ...window,
    top: window.top + bandDepth(span, (index, tone) => share(window.top + index, tone)),
    bottom: window.bottom - bandDepth(span, (index, tone) => share(window.bottom - 1 - index, tone))
  }
}

/** The picture inside its bands: the whole of it when it has none. */
export const insideBands = (pixels: Pixels): Window => {
  const whole = { left: 0, top: 0, right: pixels.width, bottom: pixels.height }
  // Twice over the columns: the bands of a frame cross, so each side is read again inside the others.
  return columnsCut(pixels, rowsCut(pixels, columnsCut(pixels, whole)))
}
