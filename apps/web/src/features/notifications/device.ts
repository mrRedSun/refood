// The browser's side of notifications: what it allows, and its subscription with its push service.
import { PushSubscription } from "@refood/domain"
import { Data, Effect, Schema } from "effect"
import { openMessage } from "../../offline/push.ts"
import { isAppPath, type Permission, type Support } from "./model/notifications.ts"

/** The browser has no worker to receive notifications, or its push service gave no subscription. */
export class SubscribeFailed extends Data.TaggedError("SubscribeFailed")<{ readonly cause: unknown }> {}

export interface PushDevice {
  readonly support: () => Support
  readonly permission: () => Permission
  /** Opens the browser's own question. Call it in the tap itself: a browser may refuse it any later. */
  readonly ask: () => Promise<Permission>
  /** The browser's subscription made with this key of the server's, a new one where it has none. */
  readonly subscribe: (publicKey: string) => Effect.Effect<PushSubscription, SubscribeFailed>
  /** Ends the subscription. A browser that fails to has its old one refused by the server's records. */
  readonly unsubscribe: Effect.Effect<void>
  /** Hears which page a tapped notification opens, when this window was chosen to show it. */
  readonly onOpen: (open: (path: string) => void) => () => void
}

/** For a view drawn outside the app. */
export const noPushDevice: PushDevice = {
  support: () => "unsupported",
  permission: () => "default",
  ask: () => Promise.resolve("default"),
  subscribe: () => Effect.fail(new SubscribeFailed({ cause: "no browser" })),
  unsubscribe: Effect.void,
  onOpen: () => () => undefined
}

/** The push service answers over the network, and a worker that fails to start is never ready. */
const patience = "15 seconds"

const base64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")

/** A subscription as the browser prints it, in the shape the server takes. */
const Printed = Schema.Struct({
  endpoint: Schema.String,
  keys: Schema.Struct({ p256dh: Schema.String, auth: Schema.String })
})
const decodePrinted = Schema.decodeUnknownEffect(Printed)
const decodeSubscription = Schema.decodeUnknownEffect(PushSubscription)

const pushManager = (container: ServiceWorkerContainer): Promise<PushManager | undefined> =>
  // `ready` waits for good where no worker was ever started, as in development.
  container
    .getRegistration()
    .then((registration) =>
      registration === undefined ? undefined : container.ready.then((ready) => ready.pushManager)
    )

const subscribeWith = async (container: ServiceWorkerContainer, publicKey: string): Promise<unknown> => {
  const manager = await pushManager(container)
  if (manager === undefined) throw new Error("no worker")
  const current = await manager.getSubscription()
  if (current !== null) {
    const key = current.options.applicationServerKey
    if (key !== null && base64url(key) === publicKey) return current.toJSON()
    // Made with an earlier key of the server's, which no push service takes a message for any more.
    await current.unsubscribe()
  }
  const made = await manager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
  return made.toJSON()
}

export const browserPushDevice = (window: Window & typeof globalThis): PushDevice => {
  const { navigator } = window
  const support = (): Support => {
    if ("serviceWorker" in navigator && "PushManager" in window && "Notification" in window) return "supported"
    // Only Apple's touch devices have `standalone`: false in the browser, where they have no notifications.
    return "standalone" in navigator && navigator.standalone === false ? "needsHomeScreen" : "unsupported"
  }
  return {
    support,
    permission: () => (support() === "supported" ? window.Notification.permission : "default"),
    ask: () => window.Notification.requestPermission(),
    subscribe: (publicKey) =>
      Effect.tryPromise({
        try: () => subscribeWith(navigator.serviceWorker, publicKey),
        catch: (cause) => new SubscribeFailed({ cause })
      }).pipe(
        Effect.flatMap(decodePrinted),
        Effect.flatMap(({ endpoint, keys }) => decodeSubscription({ endpoint, ...keys })),
        Effect.timeout(patience),
        Effect.catchTags({
          SchemaError: (cause) => Effect.fail(new SubscribeFailed({ cause })),
          TimeoutError: (cause) => Effect.fail(new SubscribeFailed({ cause }))
        })
      ),
    unsubscribe: Effect.suspend(() =>
      support() === "supported"
        ? Effect.tryPromise(async () => {
            const manager = await pushManager(navigator.serviceWorker)
            const current = await manager?.getSubscription()
            await current?.unsubscribe()
          }).pipe(Effect.timeout(patience), Effect.ignore)
        : Effect.void
    ),
    onOpen: (open) => {
      if (!("serviceWorker" in navigator)) return () => undefined
      const heard = ({ data }: MessageEvent<unknown>) => {
        if (typeof data !== "object" || data === null) return
        if (!("type" in data) || data.type !== openMessage || !("path" in data)) return
        if (isAppPath(data.path)) open(data.path)
      }
      navigator.serviceWorker.addEventListener("message", heard)
      return () => {
        navigator.serviceWorker.removeEventListener("message", heard)
      }
    }
  }
}
