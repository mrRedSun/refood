// What the service worker keeps, and for which requests. Pure, so the page, the worker and the
// build agree on the same names and the tests can read the rules without a browser.

/**
 * The paths apps/api answers: the HttpApi contract (`/api/*`, `/health`, `/media/*`) and the pages
 * and protocol endpoints it serves itself. Everything else is the web app, so no tab's path may start
 * with one of these, and the worker never answers a navigation under them with the app's page.
 */
export const serverPaths = [
  "/api",
  "/health",
  "/healthz",
  "/media",
  "/auth",
  "/invite",
  "/telegram",
  "/silpo",
  "/oauth",
  "/mcp",
  "/.well-known",
  "/privacy",
  "/terms"
] as const

const under = (pathname: string, prefix: string): boolean => pathname === prefix || pathname.startsWith(`${prefix}/`)

export const isServerPath = (pathname: string): boolean => serverPaths.some((prefix) => under(pathname, prefix))

/** The worker's own address. The browser fetches it for updates itself, past any worker. */
export const workerPath = "/sw.js"

/** Where the app's page is kept, under whichever address opened it. */
export const shellKey = "/index.html"

/** One cache per release: the page and every file it can ask for. A new release drops the old ones. */
export const shellCachePrefix = "refood-shell-"
export const shellCacheName = (version: string): string => `${shellCachePrefix}${version}`

/**
 * What a Member last read, one cache per kind. Everything under this prefix is theirs, so signing
 * out, an ended session or another Member signing in removes it all.
 */
export const dataCachePrefix = "refood-data-"

export type Bucket = "session" | "lists" | "recipes" | "media"

export const dataCacheName = (bucket: Bucket): string => `${dataCachePrefix}${bucket}`

/** The most answers each kind keeps; the oldest goes first. */
export const bucketLimits: Readonly<Record<Bucket, number>> = {
  session: 10,
  lists: 20,
  recipes: 60,
  media: 150
}

/** Who the session belongs to. A different Member's answer here drops what the last one read. */
export const memberPath = "/api/auth/me"

/** How long the network may take before what was kept is shown instead, as on a weak signal. */
export const patienceMs = 4000

export type Route =
  /** A page of the web app: the network's, or the kept page when there is none. */
  | { readonly _tag: "Page" }
  /** A file of the release: kept at install, so it is read from the cache. */
  | { readonly _tag: "File" }
  /** A read the Member may want again offline: the network's, or the kept answer. */
  | { readonly _tag: "Read"; readonly bucket: Bucket }
  /** Anything else goes to the network as if there were no worker. */
  | { readonly _tag: "Network" }

export interface RouteRequest {
  readonly method: string
  readonly url: string
  readonly mode: string
}

const network: Route = { _tag: "Network" }
const read = (bucket: Bucket): Route => ({ _tag: "Read", bucket })

/** A path's segments after a prefix, or none when the path is not under it. */
const segmentsAfter = (pathname: string, prefix: string): readonly string[] | undefined =>
  pathname === prefix
    ? []
    : pathname.startsWith(`${prefix}/`)
      ? pathname.slice(prefix.length + 1).split("/")
      : undefined

/** The api's reads that the ShoppingList, the week, Recipes and the signed-in shell open with. */
const readOf = (url: URL): Route => {
  const { pathname } = url
  if (pathname === memberPath || pathname === "/api/households/current" || pathname === "/api/avatars") {
    return read("session")
  }
  const list = segmentsAfter(pathname, "/api/shopping-lists")
  if (list?.length === 1) return read("lists")
  const week = segmentsAfter(pathname, "/api/plans")
  if (week?.length === 1) return read("lists")
  const recipe = segmentsAfter(pathname, "/api/recipes")
  if (recipe !== undefined) {
    // The library as it opens; a search is not kept.
    if (recipe.length === 0) return url.searchParams.has("q") ? network : read("recipes")
    const [id = "", ...rest] = recipe
    if (id === "deleted" || id === "photos") return network
    if (rest.length === 0) return read("recipes")
    // A Recipe read in the other language: /:id/revisions/:revisionId/translations/:locale.
    if (rest.length === 4 && rest[0] === "revisions" && rest[2] === "translations") return read("recipes")
    return network
  }
  const media = segmentsAfter(pathname, "/media")
  if (media !== undefined) {
    const [first = "", second] = media
    if (first === "chat") return network
    if (first === "avatars") return media.length === 2 ? read("media") : network
    if (media.length === 1 || (media.length === 2 && second === "thumbnail")) return read("media")
  }
  return network
}

/** Which rule answers a request the page makes. */
export const routeOf = (request: RouteRequest, origin: string): Route => {
  if (request.method !== "GET") return network
  let url: URL
  try {
    url = new URL(request.url)
  } catch {
    return network
  }
  if (url.origin !== origin) return network
  const { pathname } = url
  if (request.mode === "navigate") return isServerPath(pathname) ? network : { _tag: "Page" }
  if (pathname === workerPath) return network
  if (pathname.startsWith("/assets/")) return { _tag: "File" }
  if (isServerPath(pathname)) return readOf(url)
  // The icons and the manifest, from the public directory.
  return /^\/[\w.-]+\.(?:png|svg|webmanifest|ico)$/u.test(pathname) ? { _tag: "File" } : network
}
