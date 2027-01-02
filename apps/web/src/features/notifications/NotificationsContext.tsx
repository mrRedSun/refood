import type { ChatThreadId, MemberId } from "@refood/domain"
import { useRouter, useRouterState } from "@tanstack/react-router"
import { Effect, Option } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode
} from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { tabPaths } from "../../app/tabs.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { useTimerReporter } from "../timerReports/TimerReports.tsx"
import { noPushDevice, type PushDevice } from "./device.ts"
import { notificationsOf, type Notifications, type Remembered } from "./model/notifications.ts"
import { nothing, watchChat, type ChatAtHand, type Watch } from "./model/watch.ts"
import { readRemembered, writeRemembered } from "./remembered.ts"

const PushDeviceContext = createContext<PushDevice>(noPushDevice)
export const PushDeviceProvider = PushDeviceContext.Provider

export interface NotificationsHandle {
  readonly state: Notifications
  /** The switch, and the offer's Turn on. Call it in the tap itself: turning on may ask the browser. */
  readonly turn: (on: boolean) => void
  /** Whether the chat offers them: once, after an answer was left running. */
  readonly offered: boolean
  /** The offer is on screen, so no later visit makes it again. */
  readonly markOffered: () => void
  readonly decline: () => void
  /** Ends this browser's subscription, for a Member who leaves the device. */
  readonly forget: () => void
}

const NotificationsContext = createContext<NotificationsHandle>({
  state: { _tag: "Hidden" },
  turn: () => undefined,
  offered: false,
  markOffered: () => undefined,
  decline: () => undefined,
  forget: () => undefined
})

export const useNotifications = (): NotificationsHandle => use(NotificationsContext)

const onVisibility = (changed: () => void) => {
  document.addEventListener("visibilitychange", changed)
  return () => {
    document.removeEventListener("visibilitychange", changed)
  }
}
const isVisible = () => document.visibilityState === "visible"

/** What the page shows of the open chat now. */
const useChatAtHand = (): ChatAtHand => {
  const { threadId, history, conversation, streaming } = useChatSession()
  const visible = useSyncExternalStore(onVisibility, isVisible)
  const inChat = useRouterState({ select: (state) => state.location.pathname === tabPaths.chat })
  const last = conversation.at(-1)
  const cut =
    last?._tag === "Agent" && last.turn.status._tag === "Failed" && last.turn.status.reason === "connectionLost"
  const answer = streaming ? "running" : history !== "ready" || cut ? "unknown" : "over"
  return { threadId, answer, looking: visible && inChat }
}

/** Calls `onSeen` when an answer ended in front of the Member, and says whether one was left running. */
const useAnswerWatch = (onSeen: (threadId: ChatThreadId) => void): boolean => {
  const { threadId, answer, looking } = useChatAtHand()
  const watch = useRef<Watch>(nothing)
  const [left, setLeft] = useState(false)
  useEffect(() => {
    const next = watchChat(watch.current, { threadId, answer, looking })
    watch.current = next.watch
    if (next.left) setLeft(true)
    if (next.seen !== undefined) onSeen(next.seen)
  }, [threadId, answer, looking, onSeen])
  return left
}

/**
 * Notifications in this browser: whether they are on, turning them on and off, and telling the server
 * which answers the Member saw end, so that it notifies of the others only.
 */
export const NotificationsProvider = ({
  member,
  children
}: {
  readonly member: MemberId
  readonly children: ReactNode
}) => {
  const { t, locale } = useI18n()
  const run = useRun()
  const router = useRouter()
  const { notify } = useNotices()
  const device = use(PushDeviceContext)
  const { state: read } = useRemote(calls.pushAvailability)
  const availability = useMemo(() => (read._tag === "Ready" ? Option.some(read.value) : Option.none()), [read])

  // The browser's settings change while the app is away, so the answer is read again on each return.
  const permission = useSyncExternalStore(onVisibility, device.permission)
  const [remembered, setRemembered] = useState(readRemembered)
  const [turning, setTurning] = useState<Option.Option<boolean>>(Option.none())
  const remember = useCallback((change: Partial<Remembered>) => {
    const next = { ...readRemembered(), ...change }
    writeRemembered(next)
    setRemembered(next)
  }, [])

  const state = useMemo(
    () => notificationsOf({ availability, support: device.support(), permission, remembered, member, turning }),
    [availability, device, permission, remembered, member, turning]
  )

  // One change at a time, so that the last one asked for is the one that stays.
  const last = useRef<Promise<unknown>>(Promise.resolve())
  const inOrder = useCallback(<A,>(job: () => Promise<A>): Promise<A> => {
    const done = last.current.then(job)
    last.current = done.catch(() => undefined)
    return done
  }, [])

  const subscribe = useCallback(
    (publicKey: string) =>
      inOrder(() =>
        run(
          device
            .subscribe(publicKey)
            .pipe(Effect.flatMap((subscription) => withApi((api) => api.subscribePush({ ...subscription, locale }))))
        )
      ).then(outcomeOf),
    [inOrder, run, device, locale]
  )

  // Browsers renew a subscription by themselves, and a new sign-in is a new session to the server, so
  // each visit says again where this browser is, in the language it has now.
  const onWith = state._tag === "On" ? state.publicKey : undefined
  useEffect(() => {
    if (onWith === undefined) return
    void subscribe(onWith).then((outcome) => {
      // Out of reach, it is said again next visit. Refused, the switch must not go on promising any.
      if (outcome._tag === "Err" && outcome.error._tag === "PushSubscriptionRefused") remember({ onFor: null })
    })
  }, [onWith, subscribe, remember])

  // Another Member turned them on here and left without signing out.
  const anothers = remembered.onFor !== null && remembered.onFor !== member
  useEffect(() => {
    if (!anothers) return
    void inOrder(() =>
      run(device.unsubscribe).then(() => {
        remember({ onFor: null })
      })
    )
  }, [anothers, inOrder, run, device, remember])

  const turn = useCallback(
    (on: boolean) => {
      if (state._tag === "Off" && on) {
        const { publicKey } = state
        setTurning(Option.some(true))
        void device
          .ask()
          .catch(() => device.permission())
          .then(async (answer) => {
            if (answer !== "granted") {
              // A question closed without an answer changes nothing; a no is shown as blocked.
              remember({ offered: true })
              return
            }
            const outcome = await subscribe(publicKey)
            if (outcome._tag === "Ok") remember({ onFor: member, offered: true })
            else notify(t.notifications.failed)
          })
          .finally(() => {
            setTurning(Option.none())
          })
      }
      if (state._tag === "On" && !on) {
        setTurning(Option.some(false))
        void inOrder(() => run(device.unsubscribe.pipe(Effect.andThen(calls.unsubscribePush)))).then(() => {
          // The browser takes no more, so they are off even where the server could not be told.
          remember({ onFor: null, offered: true })
          setTurning(Option.none())
        })
      }
    },
    [state, device, subscribe, remember, member, notify, t, inOrder, run]
  )

  // Out of reach, the server may still send some, so the timers wait to be told.
  useTimerReporter(member, read._tag === "Failed" || (read._tag === "Ready" && read.value._tag === "On"))

  const silent = read._tag === "Ready" && read.value._tag === "Off"
  const left = useAnswerWatch(
    useCallback(
      (threadId) => {
        // Not told, the server sends a notification too many, and nothing worse.
        if (!silent) void run(withApi((api) => api.answerSeen(threadId)))
      },
      [run, silent]
    )
  )

  useEffect(
    () =>
      device.onOpen((path) => {
        router.history.push(path)
      }),
    [device, router]
  )

  const markOffered = useCallback(() => {
    writeRemembered({ ...readRemembered(), offered: true })
  }, [])
  const decline = useCallback(() => {
    remember({ offered: true })
  }, [remember])
  const forget = useCallback(() => {
    remember({ onFor: null })
    void inOrder(() => run(device.unsubscribe))
  }, [remember, inOrder, run, device])

  const offered = state._tag === "Off" && left && !remembered.offered
  const value = useMemo<NotificationsHandle>(
    () => ({ state, turn, offered, markOffered, decline, forget }),
    [state, turn, offered, markOffered, decline, forget]
  )
  return <NotificationsContext value={value}>{children}</NotificationsContext>
}
