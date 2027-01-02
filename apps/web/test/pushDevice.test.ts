// @vitest-environment happy-dom
// The browser's push API behind `PushDevice`, over stand-ins for the parts happy-dom lacks.
import { Effect, Exit } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { browserPushDevice } from "../src/features/notifications/device.ts"

const printed = {
  endpoint: "https://fcm.googleapis.com/fcm/send/invented",
  expirationTime: null,
  keys: { p256dh: `B${"a".repeat(86)}`, auth: "b".repeat(22) }
}
const expected = { endpoint: printed.endpoint, ...printed.keys }
/** Two keys of the server, each as bytes and as the base64url it sends. */
const keyOne = { bytes: new Uint8Array([251, 255, 1]).buffer, text: "-_8B" }
const keyTwo = { bytes: new Uint8Array([1, 2, 3]).buffer, text: "AQID" }

const stub = (name: string, value: unknown, on: object = navigator) => {
  Object.defineProperty(on, name, { value, configurable: true })
}
afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker")
  Reflect.deleteProperty(navigator, "standalone")
  vi.unstubAllGlobals()
})

const withWorker = (given: {
  readonly current?: ArrayBuffer
  readonly prints?: unknown
  readonly registered?: boolean
}) => {
  const done: string[] = []
  const made = (key: ArrayBuffer) => ({
    options: { applicationServerKey: key },
    toJSON: () => given.prints ?? printed,
    unsubscribe: () => {
      done.push("unsubscribe")
      current = null
      return Promise.resolve(true)
    }
  })
  let current = given.current === undefined ? null : made(given.current)
  const registration = {
    pushManager: {
      getSubscription: () => Promise.resolve(current),
      subscribe: (options: unknown) => {
        done.push(JSON.stringify(options))
        return Promise.resolve(made(keyTwo.bytes))
      }
    }
  }
  const container = Object.assign(new EventTarget(), {
    getRegistration: () => Promise.resolve(given.registered === false ? undefined : registration),
    ready: Promise.resolve(registration)
  })
  stub("serviceWorker", container)
  vi.stubGlobal("PushManager", Object)
  vi.stubGlobal("Notification", { permission: "granted", requestPermission: () => Promise.resolve("granted") })
  return { done, container, device: browserPushDevice(window) }
}

const asks = (key: string) => JSON.stringify({ userVisibleOnly: true, applicationServerKey: key })

describe("what the browser can do", () => {
  it("tells a phone that needs its home screen from a browser without notifications", () => {
    expect(browserPushDevice(window).support()).toBe("unsupported")
    stub("standalone", false)
    expect(browserPushDevice(window).support()).toBe("needsHomeScreen")
    expect(withWorker({}).device.support()).toBe("supported")
  })
})

describe("the subscription", () => {
  it("is made with the server's key", async () => {
    const { device, done } = withWorker({})
    expect(await Effect.runPromise(device.subscribe(keyTwo.text))).toEqual(expected)
    expect(done).toEqual([asks(keyTwo.text)])
  })

  it("is kept when it was made with this key", async () => {
    const { device, done } = withWorker({ current: keyOne.bytes })
    expect(await Effect.runPromise(device.subscribe(keyOne.text))).toEqual(expected)
    expect(done).toEqual([])
  })

  it("is made again when the server's key changed", async () => {
    const { device, done } = withWorker({ current: keyOne.bytes })
    await Effect.runPromise(device.subscribe(keyTwo.text))
    expect(done).toEqual(["unsubscribe", asks(keyTwo.text)])
  })

  it("fails as a value without a worker, or when the browser prints something else", async () => {
    for (const given of [{ registered: false }, { prints: { endpoint: printed.endpoint } }]) {
      const exit = await Effect.runPromiseExit(Effect.flip(withWorker(given).device.subscribe(keyTwo.text)))
      expect(Exit.isSuccess(exit) && exit.value._tag).toBe("SubscribeFailed")
    }
  })

  it("ends, and ending none is no failure", async () => {
    const { device, done } = withWorker({ current: keyOne.bytes })
    await Effect.runPromise(device.unsubscribe)
    await Effect.runPromise(device.unsubscribe)
    expect(done).toEqual(["unsubscribe"])
  })
})

it("passes on the worker's pages of refood, and nothing else", () => {
  const { device, container } = withWorker({})
  const opened: string[] = []
  const stop = device.onOpen((path) => opened.push(path))
  const say = (data: unknown) => container.dispatchEvent(new MessageEvent("message", { data }))
  say({ type: "refood.open", path: "/chat?thread=1" })
  for (const data of [
    { type: "refood.open", path: "//evil.example" },
    { type: "other", path: "/plan" },
    "text",
    null
  ]) {
    say(data)
  }
  stop()
  say({ type: "refood.open", path: "/plan" })
  expect(opened).toEqual(["/chat?thread=1"])
})
