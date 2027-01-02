import type { OfflineCache, OfflineCaches } from "../src/offline/worker.ts"

/** The Cache API in memory: answers by URL, keys in the order they were put. */
export const memoryCaches = (
  origin = "https://refood.example"
): OfflineCaches & { readonly names: () => readonly string[] } => {
  const stores = new Map<string, Map<string, Response>>()
  const urlOf = (request: Request | string) => new URL(typeof request === "string" ? request : request.url, origin).href
  const open = (name: string): Promise<OfflineCache> => {
    const entries = stores.get(name) ?? new Map<string, Response>()
    stores.set(name, entries)
    return Promise.resolve({
      match: (request) => Promise.resolve(entries.get(urlOf(request))?.clone()),
      put: (request, response) => {
        entries.set(urlOf(request), response.clone())
        return Promise.resolve()
      },
      delete: (request) => Promise.resolve(entries.delete(urlOf(request))),
      keys: () => Promise.resolve([...entries.keys()].map((url) => new Request(url)))
    })
  }
  return {
    open,
    keys: () => Promise.resolve([...stores.keys()]),
    delete: (name) => Promise.resolve(stores.delete(name)),
    names: () => [...stores.keys()]
  }
}
