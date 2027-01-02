// The service worker, built on its own into `/sw.js` by the `refood:offline` plugin in
// vite.config.ts, which defines `__REFOOD_RELEASE__`. It keeps the page and its files for offline
// use and what the Member last read (`worker.ts` decides). The DOM's types describe a page, not a
// worker, so the few worker APIs used here are described below and checked before use.
import { activate, install, respond, type Release } from "./worker.ts"

declare const __REFOOD_RELEASE__: Release

interface ExtendableEvent extends Event {
  readonly waitUntil: (promise: Promise<unknown>) => void
}

interface FetchEvent extends ExtendableEvent {
  readonly request: Request
  readonly respondWith: (response: Promise<Response>) => void
}

interface WorkerScope {
  readonly addEventListener: (type: string, listener: (event: Event) => void) => void
  readonly skipWaiting: () => Promise<void>
  readonly clients: { readonly claim: () => Promise<void> }
}

const isWorkerScope = (scope: unknown): scope is WorkerScope =>
  typeof scope === "object" && scope !== null && "skipWaiting" in scope && "clients" in scope

const isExtendable = (event: Event): event is ExtendableEvent => "waitUntil" in event

const isFetch = (event: Event): event is FetchEvent => "respondWith" in event && "request" in event

const scope: unknown = self

if (isWorkerScope(scope)) {
  const release = __REFOOD_RELEASE__
  const env = {
    caches,
    fetch: (request: Request) => fetch(request),
    origin: location.origin,
    now: Date.now,
    wait: (ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms)
      })
  }

  scope.addEventListener("install", (event) => {
    if (!isExtendable(event)) return
    // A new release takes over at once: every page it serves is from the network or this release.
    event.waitUntil(install(env, release).then(() => scope.skipWaiting()))
  })

  scope.addEventListener("activate", (event) => {
    if (!isExtendable(event)) return
    event.waitUntil(activate(env, release).then(() => scope.clients.claim()))
  })

  scope.addEventListener("fetch", (event) => {
    if (!isFetch(event)) return
    const answer = respond(env, release, event.request)
    if (answer !== undefined) event.respondWith(answer)
  })
}
