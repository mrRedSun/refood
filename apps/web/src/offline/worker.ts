// The service worker's answers, apart from the browser's events (`sw.ts`), so tests can run them
// against an in-memory cache and a fake network.
import {
  bucketLimits,
  dataCacheName,
  dataCachePrefix,
  memberPath,
  patienceMs,
  routeOf,
  shellCacheName,
  shellCachePrefix,
  shellKey,
  type Bucket
} from "./policy.ts"

/** The parts of the Cache API the worker uses. */
export interface OfflineCache {
  readonly match: (request: Request | string) => Promise<Response | undefined>
  readonly put: (request: Request | string, response: Response) => Promise<void>
  readonly delete: (request: Request | string) => Promise<boolean>
  readonly keys: () => Promise<readonly Request[]>
}

export interface OfflineCaches {
  readonly open: (name: string) => Promise<OfflineCache>
  readonly keys: () => Promise<readonly string[]>
  readonly delete: (name: string) => Promise<boolean>
}

export interface WorkerEnv {
  readonly caches: OfflineCaches
  readonly fetch: (request: Request) => Promise<Response>
  /** The web app's origin, the worker's own. */
  readonly origin: string
  readonly wait: (ms: number) => Promise<void>
  readonly now: () => number
}

/** What the build tells the worker: which release it is and the files that release can ask for. */
export interface Release {
  readonly version: string
  readonly files: readonly string[]
}

/** Kept in each release's cache: when it was installed, so the newest of the earlier ones is known. */
const installedKey = "/.refood-installed"

/** Keeps the page and every file of the release, or fails, so a half-kept release never takes over. */
export const install = async (env: WorkerEnv, release: Release): Promise<void> => {
  const cache = await env.caches.open(shellCacheName(release.version))
  await cache.put(installedKey, new Response(String(env.now())))
  await Promise.all(
    [shellKey, ...release.files].map(async (path) => {
      // Hashed files never change under their name; the page and the icons are asked for anew.
      const request = new Request(new URL(path, env.origin), {
        cache: path.startsWith("/assets/") ? "default" : "reload"
      })
      const response = await env.fetch(request)
      if (!response.ok) throw new Error(`The release's ${path} answered ${String(response.status)}.`)
      // A browser refuses a redirected answer to a navigation, so only its content is kept.
      await cache.put(
        path,
        response.redirected
          ? new Response(response.body, {
              status: response.status,
              statusText: response.statusText,
              headers: response.headers
            })
          : response
      )
    })
  )
}

const earlierReleases = async (env: WorkerEnv, release: Release): Promise<readonly string[]> => {
  const current = shellCacheName(release.version)
  return (await env.caches.keys()).filter((name) => name.startsWith(shellCachePrefix) && name !== current)
}

/**
 * Once this release is in charge, drops the caches of earlier ones but the newest: a page still open
 * on it can load its remaining files offline until it is reloaded.
 */
export const activate = async (env: WorkerEnv, release: Release): Promise<void> => {
  const installed = await Promise.all(
    (await earlierReleases(env, release)).map(async (name) => {
      const at = await (await env.caches.open(name)).match(installedKey)
      return { name, at: Number((await at?.text()) ?? 0) }
    })
  )
  const older = installed.toSorted((a, b) => b.at - a.at).slice(1)
  await Promise.all(older.map(({ name }) => env.caches.delete(name)))
}

/** Removes everything a Member read: on signing out, an ended session, or another Member. */
export const forgetReads = async (caches: OfflineCaches): Promise<void> => {
  const names = await caches.keys()
  await Promise.all(names.filter((name) => name.startsWith(dataCachePrefix)).map((name) => caches.delete(name)))
}

type Attempt = { readonly _tag: "Answered"; readonly response: Response } | { readonly _tag: "Unreachable" }

const attempt = (env: WorkerEnv, request: Request): Promise<Attempt> =>
  env.fetch(request).then(
    (response): Attempt => ({ _tag: "Answered", response }),
    (): Attempt => ({ _tag: "Unreachable" })
  )

/** The network's answer unless it is unreachable or failing, then the kept one. */
const usable = (outcome: Attempt): Response | undefined =>
  outcome._tag === "Answered" && outcome.response.status < 500 ? outcome.response : undefined

/**
 * Asks the network first. What was kept answers when the network is unreachable, fails, or takes
 * longer than `patienceMs` (a weak signal); with nothing kept, the network's answer is awaited.
 */
const networkFirst = async (
  env: WorkerEnv,
  network: Promise<Attempt>,
  kept: () => Promise<Response | undefined>
): Promise<Response> => {
  const first = await Promise.race([network, env.wait(patienceMs).then(() => undefined)])
  if (first !== undefined) {
    const answer = usable(first)
    if (answer !== undefined) return answer
    const fallback = await kept()
    if (fallback !== undefined) return fallback
    return first._tag === "Answered" ? first.response : Response.error()
  }
  const fallback = await kept()
  if (fallback !== undefined) return fallback
  const late = await network
  return late._tag === "Answered" ? late.response : Response.error()
}

const memberIdOf = async (response: Response): Promise<string | undefined> => {
  try {
    const body: unknown = await response.json()
    return typeof body === "object" && body !== null && "id" in body && typeof body.id === "string"
      ? body.id
      : undefined
  } catch {
    return undefined
  }
}

/** Keeps a read's answer for later, or forgets it when the network says it is gone. */
const keep = async (env: WorkerEnv, bucket: Bucket, request: Request, response: Response): Promise<void> => {
  if (response.status === 401) {
    // The session ended: nothing read under it may be shown to whoever signs in next.
    await forgetReads(env.caches)
    return
  }
  const cache = await env.caches.open(dataCacheName(bucket))
  if (response.status === 404 || response.status === 410) {
    await cache.delete(request)
    return
  }
  if (!response.ok) return
  if (new URL(request.url).pathname === memberPath) {
    const before = await cache.match(request)
    const [was, now] = await Promise.all([
      before === undefined ? undefined : memberIdOf(before),
      memberIdOf(response.clone())
    ])
    // A new session after a sign-out, or another Member: nothing read before belongs to it.
    if (was === undefined || was !== now) await forgetReads(env.caches)
  }
  // Opened again: forgetting the reads above deleted the cache this one was.
  const target = await env.caches.open(dataCacheName(bucket))
  // Removed first, so the key goes to the end and the oldest is always first.
  await target.delete(request)
  await target.put(request, response)
  const keys = await target.keys()
  const excess = keys.length - bucketLimits[bucket]
  if (excess > 0) await Promise.all(keys.slice(0, excess).map((key) => target.delete(key)))
}

const readFirstFromNetwork = (env: WorkerEnv, bucket: Bucket, request: Request): Promise<Response> => {
  const network = attempt(env, request).then(async (outcome) => {
    if (outcome._tag === "Answered") {
      // A failure to keep never stands between the Member and the answer.
      await keep(env, bucket, request, outcome.response.clone()).catch(() => undefined)
    }
    return outcome
  })
  return networkFirst(env, network, async () => (await env.caches.open(dataCacheName(bucket))).match(request))
}

const fileFromRelease = async (env: WorkerEnv, release: Release, request: Request): Promise<Response> => {
  const path = new URL(request.url).pathname
  // This release's, else the one before, for a page still open on it.
  for (const name of [shellCacheName(release.version), ...(await earlierReleases(env, release))]) {
    const kept = await (await env.caches.open(name)).match(path)
    if (kept !== undefined) return kept
  }
  return env.fetch(request)
}

const page = (env: WorkerEnv, release: Release, request: Request): Promise<Response> =>
  networkFirst(env, attempt(env, request), async () =>
    (await env.caches.open(shellCacheName(release.version))).match(shellKey)
  )

/** The worker's answer to a request, or none when the network answers it as if there were no worker. */
export const respond = (env: WorkerEnv, release: Release, request: Request): Promise<Response> | undefined => {
  const route = routeOf(request, env.origin)
  switch (route._tag) {
    case "Page":
      return page(env, release, request)
    case "File":
      return fileFromRelease(env, release, request)
    case "Read":
      return readFirstFromNetwork(env, route.bucket, request)
    case "Network":
      return undefined
  }
}
