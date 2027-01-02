import { describe, expect, it } from "vitest"
import { dataCacheName, routeOf, shellCacheName, type Route } from "../src/offline/policy.ts"
import { forgetOfflineReads } from "../src/offline/register.ts"
import { activate, install, respond, type Release, type WorkerEnv } from "../src/offline/worker.ts"
import { memoryCaches } from "./memoryCaches.ts"

const origin = "https://refood.example"
const release: Release = { version: "v2", files: ["/assets/index-abc.js", "/icon-192.png"] }

type Network = (request: Request) => Promise<Response>

const offline: Network = () => Promise.reject(new TypeError("Failed to fetch"))

let installs = 0
const now = () => (installs += 1)

const envWith = (network: { current: Network }, caches = memoryCaches()) => {
  const env: WorkerEnv = {
    caches,
    fetch: (request) => network.current(request),
    origin,
    // A weak signal is a network slower than the patience; tests decide by never answering.
    wait: () => new Promise<void>((resolve) => setTimeout(resolve, 5)),
    now: () => now()
  }
  return { env, caches }
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const get = (path: string) => new Request(new URL(path, origin))

/** A navigation: `new Request` cannot be made in `navigate` mode, so the mode is put on after. */
const navigation = (path: string): Request => {
  const request = get(path)
  Object.defineProperty(request, "mode", { value: "navigate" })
  return request
}

const answer = async (env: WorkerEnv, request: Request): Promise<Response> => {
  const response = respond(env, release, request)
  if (response === undefined) throw new Error(`${request.url} went to the network`)
  return response
}

describe("which requests the worker answers", () => {
  const route = (path: string, method = "GET", mode = "cors"): Route =>
    routeOf({ method, url: new URL(path, origin).href, mode }, origin)

  it("answers the app's pages, but never one under the server's paths", () => {
    expect(route("/plan?week=2027-01-04", "GET", "navigate")._tag).toBe("Page")
    expect(route("/recipes/abc", "GET", "navigate")._tag).toBe("Page")
    for (const path of ["/auth/sign-in?returnTo=/", "/invite/x", "/api/auth/me", "/privacy", "/silpo/callback"]) {
      expect(route(path, "GET", "navigate")._tag, path).toBe("Network")
    }
  })

  it("keeps the reads the list, the week and Recipes open with", () => {
    for (const path of [
      "/api/auth/me",
      "/api/households/current",
      "/api/shopping-lists/current",
      "/api/plans/2027-01-04",
      "/api/recipes",
      "/api/recipes?limit=50",
      "/api/recipes/abc",
      "/api/recipes/abc/revisions/def/translations/uk",
      "/media/abc",
      "/media/abc/thumbnail"
    ]) {
      expect(route(path)._tag, path).toBe("Read")
    }
  })

  it("leaves writes, searches, chats and everything else to the network", () => {
    expect(route("/api/shopping-lists/current", "PATCH")._tag).toBe("Network")
    expect(route("/api/recipes?q=soup")._tag).toBe("Network")
    expect(route("/api/recipes/deleted")._tag).toBe("Network")
    expect(route("/api/recipes/abc/revisions")._tag).toBe("Network")
    expect(route("/api/chat/threads")._tag).toBe("Network")
    expect(route("/media/chat/abc")._tag).toBe("Network")
    expect(route("/")._tag).toBe("Network")
    expect(route("/sw.js")._tag).toBe("Network")
    expect(routeOf({ method: "GET", url: "https://elsewhere.example/api/auth/me", mode: "cors" }, origin)._tag).toBe(
      "Network"
    )
  })

  it("reads the release's files from the cache", () => {
    expect(route("/assets/index-abc.js")._tag).toBe("File")
    expect(route("/manifest.webmanifest")._tag).toBe("File")
  })
})

describe("the service worker", () => {
  const installed = async () => {
    const network = {
      current: (request: Request) => Promise.resolve(new Response(`file ${new URL(request.url).pathname}`))
    }
    const { env, caches } = envWith(network)
    await install(env, release)
    return { env, caches, network }
  }

  it("keeps the page and every file of the release when it installs", async () => {
    const { env, network } = await installed()
    network.current = offline
    expect(await (await answer(env, navigation("/plan"))).text()).toBe("file /index.html")
    expect(await (await answer(env, get("/assets/index-abc.js"))).text()).toBe("file /assets/index-abc.js")
  })

  it("does not take over when a file of the release is missing", async () => {
    const network = {
      current: (request: Request) =>
        Promise.resolve(new Response("", { status: new URL(request.url).pathname === "/icon-192.png" ? 404 : 200 }))
    }
    const { env } = envWith(network)
    await expect(install(env, release)).rejects.toThrow(/icon-192/)
  })

  it("shows the network's page while there is a network, so a new release is seen at once", async () => {
    const { env, network } = await installed()
    network.current = () => Promise.resolve(new Response("new release"))
    expect(await (await answer(env, navigation("/plan"))).text()).toBe("new release")
  })

  it("shows the kept page when the network is too slow, as on a weak signal", async () => {
    const { env, network } = await installed()
    network.current = () => new Promise<Response>(() => undefined)
    expect(await (await answer(env, navigation("/plan"))).text()).toBe("file /index.html")
  })

  it("drops earlier releases once it is in charge, but the newest, for a page still open on it", async () => {
    const network = {
      current: (request: Request) => Promise.resolve(new Response(`file ${new URL(request.url).pathname}`))
    }
    const { env, caches } = envWith(network)
    await install(env, { ...release, version: "v0" })
    await install(env, { version: "v1", files: ["/assets/index-old.js"] })
    await install(env, release)
    await caches.open(dataCacheName("lists"))
    await activate(env, release)
    expect(caches.names().toSorted()).toEqual(
      [dataCacheName("lists"), shellCacheName("v1"), shellCacheName("v2")].toSorted()
    )
    network.current = offline
    expect(await (await answer(env, get("/assets/index-old.js"))).text()).toBe("file /assets/index-old.js")
  })

  it("answers a read from the network, and with what was kept once offline", async () => {
    const { env, network } = await installed()
    network.current = () => Promise.resolve(json({ id: "list", version: 3 }))
    expect(await (await answer(env, get("/api/shopping-lists/current"))).json()).toEqual({ id: "list", version: 3 })
    network.current = offline
    expect(await (await answer(env, get("/api/shopping-lists/current"))).json()).toEqual({ id: "list", version: 3 })
  })

  it("fails a read it has nothing kept for, as the network would", async () => {
    const { env, network } = await installed()
    network.current = offline
    expect((await answer(env, get("/api/shopping-lists/current"))).type).toBe("error")
  })

  it("forgets a read the api says is gone", async () => {
    const { env, network } = await installed()
    network.current = () => Promise.resolve(json({ id: "list" }))
    await answer(env, get("/api/shopping-lists/current"))
    network.current = () => Promise.resolve(json({ _tag: "ShoppingListNotFound" }, 404))
    expect((await answer(env, get("/api/shopping-lists/current"))).status).toBe(404)
    network.current = offline
    expect((await answer(env, get("/api/shopping-lists/current"))).type).toBe("error")
  })

  it("forgets what an earlier session read when a new one starts", async () => {
    const { env, caches, network } = await installed()
    network.current = () => Promise.resolve(json({ id: "list" }))
    // A read that answered after signing out had removed everything.
    await answer(env, get("/api/shopping-lists/current"))
    network.current = () => Promise.resolve(json({ id: "oleh" }))
    await answer(env, get("/api/auth/me"))
    expect(caches.names()).not.toContain(dataCacheName("lists"))
  })

  it("forgets every read when the session ends, or another Member signs in", async () => {
    const { env, caches, network } = await installed()
    network.current = (request) =>
      Promise.resolve(new URL(request.url).pathname === "/api/auth/me" ? json({ id: "marta" }) : json({ id: "list" }))
    await answer(env, get("/api/auth/me"))
    await answer(env, get("/api/shopping-lists/current"))
    expect(caches.names()).toContain(dataCacheName("lists"))

    network.current = (request) =>
      Promise.resolve(new URL(request.url).pathname === "/api/auth/me" ? json({ id: "oleh" }) : json({}, 500))
    await answer(env, get("/api/auth/me"))
    expect(caches.names()).not.toContain(dataCacheName("lists"))

    network.current = () => Promise.resolve(json({ _tag: "SignInRequired" }, 401))
    await answer(env, get("/api/recipes/abc"))
    expect(caches.names().filter((name) => name.startsWith("refood-data-"))).toEqual([])
    expect(caches.names()).toContain(shellCacheName("v2"))
  })

  it("keeps a limited number of Recipes, dropping the one read longest ago", async () => {
    const { env, caches, network } = await installed()
    network.current = (request) => Promise.resolve(json({ url: request.url }))
    for (let index = 0; index < 61; index += 1) await answer(env, get(`/api/recipes/r${String(index)}`))
    network.current = offline
    expect((await answer(env, get("/api/recipes/r0"))).type).toBe("error")
    expect((await answer(env, get("/api/recipes/r60"))).ok).toBe(true)
    expect(await (await caches.open(dataCacheName("recipes"))).keys()).toHaveLength(60)
  })

  it("lets signing out remove every read and keep the app's files", async () => {
    const { env, caches, network } = await installed()
    network.current = () => Promise.resolve(json({ id: "list" }))
    await answer(env, get("/api/shopping-lists/current"))
    await forgetOfflineReads(caches)
    expect(caches.names()).toEqual([shellCacheName("v2")])
    await expect(forgetOfflineReads(undefined)).resolves.toBeUndefined()
  })
})
