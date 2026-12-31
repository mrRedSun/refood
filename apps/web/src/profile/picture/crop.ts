/** A photo's size in its own pixels, upright. */
export interface Size {
  readonly width: number
  readonly height: number
}

/** Which square of the photo is kept: its centre in photo pixels, and how far it is zoomed in. */
export interface Crop {
  readonly x: number
  readonly y: number
  /** 1 takes as much as fits; `maxZoom` a quarter of that edge. */
  readonly zoom: number
}

export const minZoom = 1
export const maxZoom = 4
/** One press of an arrow key moves the photo this much of the window. */
export const keyPan = 0.05
/** One press of plus or minus changes the zoom by this factor. */
export const keyZoom = 1.15

const within = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high)

/** The kept square's edge in photo pixels. */
export const edgeOf = (size: Size, crop: Crop): number => Math.min(size.width, size.height) / crop.zoom

/** The same crop, zoomed within its limits and moved so the square stays on the photo. */
export const clampCrop = (size: Size, crop: Crop): Crop => {
  const zoom = within(crop.zoom, minZoom, maxZoom)
  const half = edgeOf(size, { ...crop, zoom }) / 2
  return { zoom, x: within(crop.x, half, size.width - half), y: within(crop.y, half, size.height - half) }
}

export const centredCrop = (size: Size): Crop => ({ x: size.width / 2, y: size.height / 2, zoom: minZoom })

/** The photo dragged by `dx` and `dy`, each a fraction of the window's width. */
export const panCrop = (size: Size, crop: Crop, dx: number, dy: number): Crop => {
  const edge = edgeOf(size, crop)
  return clampCrop(size, { ...crop, x: crop.x - dx * edge, y: crop.y - dy * edge })
}

/** Zoomed to `zoom`, keeping what is under `at` (fractions of the window from its corner) where it is. */
export const zoomCrop = (size: Size, crop: Crop, zoom: number, at = { x: 0.5, y: 0.5 }): Crop => {
  const next = within(zoom, minZoom, maxZoom)
  const change = edgeOf(size, crop) - edgeOf(size, { ...crop, zoom: next })
  return clampCrop(size, { zoom: next, x: crop.x + (at.x - 0.5) * change, y: crop.y + (at.y - 0.5) * change })
}

/** The kept square: its corner and edge in photo pixels. */
export const sourceSquare = (size: Size, crop: Crop) => {
  const edge = edgeOf(size, crop)
  return { x: crop.x - edge / 2, y: crop.y - edge / 2, edge }
}
