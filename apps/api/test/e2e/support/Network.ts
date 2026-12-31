import { Effect } from "effect"

const loopback = new Set(["127.0.0.1", "localhost", "[::1]"])

const hostOf = (input: string | URL | Request): string =>
  new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url).host

/**
 * While the scope is open, `fetch` reaches loopback addresses only: the app, the test issuer and
 * any fake server the suite starts. Anything else fails at once, before a connection is made, and
 * is recorded, so a scenario can assert that it sent nothing out. The app's own HTTP clients go
 * through the global `fetch`; the guarded fetcher dials by address and is checked by the
 * scenarios themselves.
 */
export const loopbackOnly = Effect.acquireRelease(
  Effect.sync(() => {
    const original = globalThis.fetch
    const refused: string[] = []
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      const host = hostOf(input)
      if (loopback.has(new URL(`http://${host}`).hostname)) {
        return original(input, init)
      }
      refused.push(host)
      return Promise.reject(new TypeError(`The end-to-end suite never leaves localhost, not even for ${host}`))
    }
    return { original, refused }
  }),
  ({ original }) =>
    Effect.sync(() => {
      globalThis.fetch = original
    })
).pipe(Effect.map(({ refused }) => ({ outbound: (): readonly string[] => [...refused] })))
