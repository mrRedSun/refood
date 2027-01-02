// The demo's dish pictures (public/photos) and the ids they are served under at /media, as a chat card
// names a photo. Plain data, so vite.config.ts can read it too.

export const photoIds = {
  buckwheat: "00000001-d3e0-4a11-8b22-000000000050",
  soup: "00000002-d3e0-4a11-8b22-000000000050",
  syrnyky: "00000003-d3e0-4a11-8b22-000000000050",
  salmon: "00000004-d3e0-4a11-8b22-000000000050",
  curry: "00000005-d3e0-4a11-8b22-000000000050",
  porridge: "00000006-d3e0-4a11-8b22-000000000050",
  salad: "00000007-d3e0-4a11-8b22-000000000050"
} as const

export type PhotoName = keyof typeof photoIds
