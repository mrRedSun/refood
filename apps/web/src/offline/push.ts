// The worker's side of notifications: showing what the server sent, and opening its page when tapped.
// The server decides who gets one, so each that arrives is shown, as browsers require.

/** What the worker asks a window to do; the page checks the path again (features/notifications). */
export const openMessage = "refood.open"

interface Shown {
  readonly title: string
  readonly options: {
    readonly body?: string
    readonly tag?: string
    readonly icon: string
    readonly badge: string
    readonly data: { readonly path: string }
  }
}

/** The worker's windows and notifications, as far as they are used here. */
export interface PushScope {
  readonly showNotification: (title: string, options: Shown["options"]) => Promise<void>
  readonly windows: () => Promise<readonly PushWindow[]>
  readonly openWindow: (path: string) => Promise<unknown>
}

export interface PushWindow {
  readonly focused: boolean
  readonly focus: () => Promise<unknown>
  readonly postMessage: (message: { readonly type: typeof openMessage; readonly path: string }) => void
}

const icon = "/icon-192.png"
/** The logo in one colour, which Android shows in the status bar; it keeps only the shape. */
const badge = "/badge-96.png"

const parsed = (text: string | undefined): unknown => {
  try {
    return text === undefined ? undefined : JSON.parse(text)
  } catch {
    return undefined
  }
}

const pathIn = (value: unknown): string =>
  typeof value === "object" &&
  value !== null &&
  "path" in value &&
  typeof value.path === "string" &&
  /^\/(?![/\\])/u.test(value.path)
    ? value.path
    : "/"

/** The notification for what arrived. One that cannot be read still says who it is from. */
export const notificationFor = (text: string | undefined): Shown => {
  const notice = parsed(text)
  const data = { path: pathIn(notice) }
  if (
    typeof notice === "object" &&
    notice !== null &&
    "title" in notice &&
    typeof notice.title === "string" &&
    "body" in notice &&
    typeof notice.body === "string" &&
    "tag" in notice &&
    typeof notice.tag === "string"
  ) {
    return { title: notice.title, options: { body: notice.body, tag: notice.tag, icon, badge, data } }
  }
  return { title: "refood", options: { icon, badge, data } }
}

export const showPush = (scope: PushScope, text: string | undefined): Promise<void> => {
  const { title, options } = notificationFor(text)
  return scope.showNotification(title, options)
}

/** Opens the page in the window already open, which keeps what the Member was doing, or in a new one. */
export const openTapped = async (scope: PushScope, data: unknown): Promise<void> => {
  const path = pathIn(data)
  const windows = await scope.windows()
  const window = windows.find(({ focused }) => focused) ?? windows[0]
  if (window === undefined) {
    await scope.openWindow(path)
    return
  }
  window.postMessage({ type: openMessage, path })
  await window.focus()
}
