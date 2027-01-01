// The browser's offer to install the app, and what this device has answered. main.tsx makes the store
// before the app renders, so an offer that comes early is not lost.
import { Option, Schema } from "effect"

export const installKey = "refood.install"

/** How long the card stays away after "Not now", or a no in the browser's own dialog. */
export const snoozeMs = 30 * 24 * 60 * 60 * 1000

/** What this device remembers about the card. */
const Answer = Schema.TaggedUnion({
  Snoozed: { until: Schema.Int },
  Installed: {}
})
type Answer = typeof Answer.Type

const AnswerJson = Schema.fromJsonString(Answer)
const decodeAnswer = Schema.decodeUnknownOption(AnswerJson)
const encodeAnswer = Schema.encodeSync(AnswerJson)

const Choice = Schema.Struct({ outcome: Schema.Literals(["accepted", "dismissed"]) })
const decodeChoice = Schema.decodeUnknownOption(Choice)

/** Chromium's `beforeinstallprompt`, which no other browser has. */
interface Prompt {
  readonly prompt: () => Promise<unknown>
  readonly userChoice: Promise<unknown>
}

const isPrompt = (event: Event): event is Event & Prompt =>
  "prompt" in event &&
  typeof event.prompt === "function" &&
  "userChoice" in event &&
  event.userChoice instanceof Promise

export type Install =
  /** No offer: Firefox, iOS, an app's own browser, an installed app, or an offer already used. */
  | { readonly _tag: "Unavailable" }
  /** The browser can install. `card` says whether to offer it unasked; Profile always may. */
  | { readonly _tag: "Available"; readonly card: boolean }

export interface InstallStore {
  readonly read: () => Install
  readonly subscribe: (onChange: () => void) => () => void
  /** Opens the browser's own dialog. The offer is spent, whatever is answered. */
  readonly install: () => void
  /** "Not now": no card for 30 days. */
  readonly later: () => void
}

export interface InstallEnvironment {
  readonly now: () => number
  /** Whether this page already runs as an installed app. */
  readonly standalone: () => boolean
}

const unavailable: Install = { _tag: "Unavailable" }

/** A store that never has anything to offer, for a view drawn outside the app. */
export const noInstall: InstallStore = {
  read: () => unavailable,
  subscribe: () => () => undefined,
  install: () => undefined,
  later: () => undefined
}

// A browser that refuses storage throws; the answer then lasts as long as the page.
const remembered = (): Option.Option<Answer> => {
  try {
    return Option.flatMap(Option.fromNullOr(window.localStorage.getItem(installKey)), decodeAnswer)
  } catch {
    return Option.none()
  }
}

const remember = (answer: Answer): void => {
  try {
    window.localStorage.setItem(installKey, encodeAnswer(answer))
  } catch {
    // Refused: see above.
  }
}

export const createInstallStore = (target: EventTarget, { now, standalone }: InstallEnvironment): InstallStore => {
  let offer: Prompt | undefined
  let answer = remembered()
  let state: Install = unavailable
  const listeners = new Set<() => void>()

  const quiet = (): boolean => Option.exists(answer, (given) => given._tag === "Installed" || now() < given.until)

  const publish = () => {
    state = offer === undefined ? unavailable : { _tag: "Available", card: !standalone() && !quiet() }
    for (const listener of listeners) listener()
  }

  const answered = (given: Answer) => {
    answer = Option.some(given)
    remember(given)
    publish()
  }

  const later = () => {
    answered({ _tag: "Snoozed", until: now() + snoozeMs })
  }

  target.addEventListener("beforeinstallprompt", (event) => {
    if (!isPrompt(event)) return
    // Holds back the browser's own bar.
    event.preventDefault()
    offer = event
    publish()
  })
  target.addEventListener("appinstalled", () => {
    offer = undefined
    answered({ _tag: "Installed" })
  })

  return {
    read: () => state,
    subscribe: (onChange) => {
      listeners.add(onChange)
      return () => {
        listeners.delete(onChange)
      }
    },
    install: () => {
      const asked = offer
      if (asked === undefined) return
      offer = undefined
      publish()
      asked
        .prompt()
        .then(() => asked.userChoice)
        .then((choice) => {
          Option.map(decodeChoice(choice), ({ outcome }) => {
            if (outcome === "accepted") answered({ _tag: "Installed" })
            else later()
          })
        })
        // A dialog the browser would not open changes nothing; it offers again on a later visit.
        .catch(() => undefined)
    },
    later
  }
}
