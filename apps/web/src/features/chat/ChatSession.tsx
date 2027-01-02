import {
  type AgentCheckpointId,
  type ChatCardId,
  type ChatHistoryMessage,
  ChatMessageId,
  type ChatPhotoId,
  type ChatThread,
  type ChatThreadId,
  type Locale,
  type MemberId,
  type PantryPhotoApplyRequest,
  type WeekDraftApplyRequest,
  type RecipeId
} from "@refood/domain"
import { Effect, Option, Stream } from "effect"
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
  type RefObject
} from "react"
import { lasting, nextReturn, staleAfter } from "../../api/lasting.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRemote, type RemoteHandle } from "../../api/useRemote.ts"
import { useLookForPhotos } from "../../api/useLookForPhotos.ts"
import { useRun, type AppServices } from "../../api/Run.tsx"
import { useCall } from "../../api/useCall.ts"
import { calls, withApi } from "../../api/WebApi.ts"
import type { Place } from "./place.ts"
import { usePlace } from "./usePlace.ts"
import { useUndo } from "../undo/useUndo.ts"
import { createDraftStore, returnedToDraft, takenFromDraft, type DraftKey, type DraftStore } from "./drafts.ts"
import { answerTo, followAnswer, stopAnswer } from "./following.ts"
import { photoBytes, returnedPhotos, takenPhotos, type ReadyPhoto, type ShownPhoto } from "./photos.ts"
import type { Description } from "./proposal.ts"
import {
  cardsWithoutPhoto,
  conversationReducer,
  isStreaming,
  type Conversation,
  type Proposal,
  type ProposalSignal,
  type SendProblem
} from "./model/turn.ts"

export type History = "ready" | "loading" | "failed"

/** How a tap on a photo's card ended. Only `applied` wrote anything, as far as is known. */
export type PhotoApplyOutcome = "applied" | "stale" | "superseded" | "missing" | "full" | "failed"
export type WeekApplyOutcome = "applied" | "stale" | "superseded" | "missing" | "failed"

/** The Member's chats, loaded once for the sidebar, the list beside a chat and the phone's sheet. */
export type Threads = RemoteHandle<readonly ChatThread[], Effect.Error<typeof calls.threads>>

export interface ChatSession {
  readonly threads: Threads
  /** Creates a chat, without opening it. Nothing when it could not be created. */
  readonly startThread: () => Promise<ChatThreadId | undefined>
  readonly threadId: ChatThreadId | undefined
  readonly history: History
  readonly conversation: Conversation
  readonly streaming: boolean
  /** Shows a thread, loading what was said in it, and follows an answer still being written there. */
  readonly open: (id: ChatThreadId) => void
  /** Loads the open thread again, as after a dropped connection. */
  readonly reload: () => void
  /** What is typed and not sent yet, per chat. Only the field subscribes, so a keystroke draws nothing else. */
  readonly drafts: DraftStore
  /** Where a chat was left for a Recipe opened from it. */
  readonly place: RefObject<Place | undefined>
  /**
   * Sends a message, starting a thread first when none is open, and takes it out of the draft. One that
   * could not be sent, or was sent while a turn was running, goes back into its chat's draft.
   */
  readonly send: (text: string, photos: readonly ReadyPhoto[], locale: Locale) => void
  /** Sends a message that could not be sent once more. */
  readonly retry: (key: number, text: string, photos: readonly ShownPhoto[], locale: Locale) => void
  /** Deletes one of the Member's chats. Answers whether it was deleted. */
  readonly remove: (id: ChatThreadId) => Promise<boolean>
  readonly stop: () => void
  readonly apply: (key: number, index: number, proposal: Proposal, description: Description) => void
  readonly undo: (key: number, checkpointId: AgentCheckpointId) => void
  /** Saves a suggested Recipe from its card, answering with the Recipe. None when it could not be saved. */
  readonly saveSuggestion: (key: number, cardId: ChatCardId) => Promise<Option.Option<RecipeId>>
  /** Writes what is ticked on a photo's card. */
  readonly applyPantryPhoto: (
    key: number,
    cardId: ChatCardId,
    request: PantryPhotoApplyRequest
  ) => Promise<PhotoApplyOutcome>
  /** Saves a chef's week and fills the plan with it. */
  readonly applyWeekDraft: (
    key: number,
    cardId: ChatCardId,
    request: WeekDraftApplyRequest
  ) => Promise<WeekApplyOutcome>
  /** The entry to bring into view once, after the Member sends. Replies never move the scroll. */
  readonly takeScrollTarget: () => number | undefined
}

/** Seconds between two looks at whether a tapped change is through, when its own connection was cut. */
const applyingLook = "2 seconds"

/** The answer on screen, or a wait for one. */
interface Shown {
  readonly controller: AbortController
  /** Set once it is known which message is being answered. */
  turn: { readonly messageId: ChatMessageId; readonly key: number } | undefined
}

/** A message on its way to the server, on screen or not. */
interface Sending extends Shown {
  turn: { readonly messageId: ChatMessageId; readonly key: number }
  readonly text: string
  readonly photos: readonly ShownPhoto[]
  /** `posted` may have arrived; `taken` is the server's now, whoever goes on following it. */
  phase: "uploading" | "posted" | "taken"
  stopped: boolean
  /** Settles once the server answered to its end, or it was given up. */
  delivered: Promise<void>
}

/** A message given back to its draft that the server may have all the same. */
interface Doubtful {
  readonly messageId: ChatMessageId
  readonly text: string
  readonly photos: readonly ReadyPhoto[]
}

const samePhotos = (first: readonly ReadyPhoto[], second: readonly ReadyPhoto[]): boolean =>
  first.map((photo) => photo.key).join(" ") === second.map((photo) => photo.key).join(" ")

/** The clock and the chance of a reply's first moment, read here, so the reducer stays pure. */
const moment = () => ({ at: performance.now(), seed: Math.floor(Math.random() * 4_294_967_296) })

const ChatContext = createContext<ChatSession | undefined>(undefined)

/**
 * The open conversation. It lives above the tabs, so a reply keeps streaming, and its Undo stays,
 * while the Member looks at another tab.
 */
export const ChatSessionProvider = ({
  member,
  children
}: {
  readonly member: MemberId
  readonly children: ReactNode
}) => {
  const run = useRun()
  // What it runs is interrupted when the Member signs out.
  const call = useCall()
  const [drafts] = useState(() => createDraftStore(member))
  const undoCheckpoint = useUndo()
  const { state: threadsState, reload: reloadThreads, replace: replaceThreads } = useRemote(calls.threads)
  const threads = useMemo(
    () => ({ state: threadsState, reload: reloadThreads, replace: replaceThreads }),
    [threadsState, reloadThreads, replaceThreads]
  )
  const [conversation, dispatch] = useReducer(conversationReducer, [])
  const [threadId, setThreadId] = useState<ChatThreadId | undefined>(undefined)
  const [history, setHistory] = useState<History>("ready")
  const current = useRef<ChatThreadId | undefined>(undefined)
  const place = usePlace(current)
  const nextKey = useRef(0)
  const scrollTarget = useRef<number | undefined>(undefined)
  // One answer is shown at a time. What no longer is the one here draws nothing.
  const showing = useRef<Shown | undefined>(undefined)
  const sending = useRef(new Map<ChatThreadId, Sending>())
  const doubtful = useRef(new Map<DraftKey, Doubtful>())
  /** The last Stop, until the server has done it, so the next message does not meet the old answer. */
  const stopping = useRef<Promise<unknown>>(Promise.resolve())
  const loadFailed = useRef(false)

  const unpictured = cardsWithoutPhoto(conversation).join(" ")
  const streaming = isStreaming(conversation)
  const waiting = threadId === undefined || streaming || unpictured === "" ? "" : `${threadId} ${unpictured}`
  useLookForPhotos(waiting, () => {
    if (threadId === undefined) return
    void run(withApi((api) => api.messages(threadId))).then((exit) => {
      const outcome = outcomeOf(exit)
      if (current.current === threadId && outcome._tag === "Ok") {
        dispatch({ _tag: "PhotosRead", messages: outcome.value })
      }
    })
  })

  // A thread that is no longer listed was deleted or is no longer shared, and takes its draft with it.
  useEffect(() => {
    if (threadsState._tag !== "Ready") return
    const kept = new Set(threadsState.value.map((thread) => thread.id))
    if (current.current !== undefined) kept.add(current.current)
    drafts.keepOnly(kept)
  }, [drafts, threadsState])

  /**
   * Takes the answer off the screen. It goes on at the server. A message still on its way there goes
   * on too, and is let go once it has arrived.
   */
  const leave = useCallback(() => {
    const left = showing.current
    showing.current = undefined
    const onItsWay = [...sending.current.values()].some((each) => each === left && each.phase !== "taken")
    if (!onItsWay) left?.controller.abort()
  }, [])

  /** Looks at a thread's tapped changes until none is being applied. */
  const watchApplying = useCallback(
    (id: ChatThreadId) => {
      const look: Effect.Effect<void, unknown, AppServices> = withApi((api) => lasting(() => api.messages(id))).pipe(
        Effect.flatMap((messages) => {
          if (current.current !== id) return Effect.void
          dispatch({ _tag: "ProposalsRead", messages })
          return messages.some((message) => message.applying.length > 0)
            ? Effect.andThen(Effect.sleep(applyingLook), look)
            : Effect.void
        })
      )
      void call(look).then((outcome) => {
        // Not known after all: shown as not applied. A second tap is safe, since the server applies each once.
        if (outcome._tag === "Err" && current.current === id) dispatch({ _tag: "ProposalsRead", messages: [] })
      })
    },
    [call]
  )

  /** The ways to bring the open thread up to date: each draws only while it is still the one shown. */
  const thread = useCallback(
    (id: ChatThreadId) => {
      const draw = (messages: readonly ChatHistoryMessage[]) => {
        nextKey.current = messages.length
        dispatch({ _tag: "Loaded", messages })
        setHistory("ready")
        const back = doubtful.current.get(id)
        if (back !== undefined && messages.some((message) => message.id === back.messageId)) {
          // It had arrived, so it is not waiting to be sent.
          doubtful.current.delete(id)
          drafts.write(id, takenFromDraft(drafts.read(id), back.text))
          drafts.setPhotos(id, takenPhotos(drafts.photos(id), back.photos))
        }
        if (messages.some((message) => message.applying.length > 0)) watchApplying(id)
      }

      /** Shows the messages as read, and then the answer being written there, if there is one. */
      const follow = (messages: readonly ChatHistoryMessage[], again: boolean) => {
        draw(messages)
        const own = sending.current.get(id)
        if (
          own !== undefined &&
          !own.stopped &&
          own.phase !== "taken" &&
          !messages.some((message) => message.id === own.turn.messageId)
        ) {
          // Left before it reached the server, and it still has not.
          const key = nextKey.current
          nextKey.current += 2
          own.turn = { messageId: own.turn.messageId, key }
          showing.current = own
          dispatch({ _tag: "Sent", key, text: own.text, photos: own.photos, ...moment() })
          return
        }
        const mine: Shown = { controller: new AbortController(), turn: undefined }
        showing.current = mine
        const following = followAnswer(
          id,
          ({ message, messageId, photos }) => {
            if (showing.current !== mine) return
            const at = messages.findIndex((stored) => stored.id === messageId)
            const key = at === -1 ? messages.length : at
            mine.turn = { messageId, key }
            nextKey.current = key + 2
            dispatch({ _tag: "Attached", key, text: message, photos, ...moment() })
          },
          (event) => {
            if (showing.current === mine && mine.turn !== undefined) {
              dispatch({ _tag: "Event", key: mine.turn.key + 1, event, at: performance.now() })
            }
          }
        )
        void call(following, mine.controller).then((outcome) => {
          if (showing.current !== mine || outcome._tag === "Interrupted") return
          if (outcome._tag === "Err") {
            refreshOnReturn(mine)
            return
          }
          switch (outcome.value) {
            case "over":
              showing.current = undefined
              reloadThreads()
              return
            case "stored":
              refresh(mine, true)
              return
            case "idle":
              // The answer may have ended between reading the messages and asking for it.
              if (again && messages.at(-1)?.author === "member") refresh(mine, false)
              else showing.current = undefined
          }
        })
      }

      /** Reads the thread again in place, for what `mine` no longer follows. */
      const refresh = (mine: Shown, again: boolean) => {
        void call(
          withApi((api) => lasting(() => api.messages(id))),
          mine.controller
        ).then((outcome) => {
          if (showing.current !== mine) return
          if (outcome._tag === "Ok") follow(outcome.value, again)
          else if (outcome._tag === "Err") refreshOnReturn(mine)
        })
      }

      /** The server stayed out of reach. Says so, and goes on by itself once the app or the network is back. */
      const refreshOnReturn = (mine: Shown) => {
        if (mine.turn !== undefined) dispatch({ _tag: "Cut", key: mine.turn.key + 1, how: "connectionLost" })
        const wait: Shown = { controller: new AbortController(), turn: undefined }
        showing.current = wait
        void call(nextReturn(), wait.controller).then((outcome) => {
          if (showing.current === wait && outcome._tag === "Ok") refresh(wait, true)
        })
      }

      return { follow, refresh, refreshOnReturn }
    },
    [call, drafts, reloadThreads, watchApplying]
  )

  const load = useCallback(
    (id: ChatThreadId) => {
      loadFailed.current = false
      leave()
      current.current = id
      setThreadId(id)
      setHistory("loading")
      dispatch({ _tag: "Loaded", messages: [] })
      const mine: Shown = { controller: new AbortController(), turn: undefined }
      showing.current = mine
      void call(
        withApi((api) => api.messages(id)),
        mine.controller
      ).then((outcome) => {
        if (showing.current !== mine) return
        if (outcome._tag === "Ok") {
          thread(id).follow(outcome.value, true)
        } else if (outcome._tag === "Err") {
          showing.current = undefined
          loadFailed.current = true
          setHistory("failed")
        }
      })
    },
    [call, leave, thread]
  )

  const open = useCallback(
    (id: ChatThreadId) => {
      // The same thread is loaded again only after a failure, or when asked to reload.
      if (current.current !== id || loadFailed.current) load(id)
    },
    [load]
  )

  const reload = useCallback(() => {
    if (current.current !== undefined) load(current.current)
  }, [load])

  const startThread = useCallback(async () => {
    const created = outcomeOf(await run(calls.createThread))
    if (created._tag !== "Ok") return undefined
    reloadThreads()
    return created.value.id
  }, [run, reloadThreads])

  /** Uploads a message's photos, answering the ids that name them or why they could not be sent. */
  const upload = useCallback(
    async (
      photos: readonly ReadyPhoto[],
      controller: AbortController
    ): Promise<
      | { readonly _tag: "Uploaded"; readonly ids: readonly ChatPhotoId[] }
      | { readonly _tag: "Failed"; readonly problem: SendProblem }
    > => {
      const outcome = await call(
        withApi((api) =>
          Effect.forEach(
            photos,
            (photo) => Effect.flatMap(photoBytes(photo), (bytes) => lasting(() => api.uploadPhoto(bytes))),
            { concurrency: 2 }
          )
        ),
        controller
      )
      if (outcome._tag === "Ok") return { _tag: "Uploaded", ids: outcome.value }
      if (outcome._tag !== "Err") return { _tag: "Failed", problem: "failed" }
      if (outcome.error._tag === "ChatPhotoRefused") return { _tag: "Failed", problem: outcome.error.reason }
      return { _tag: "Failed", problem: outcome.error._tag === "ApiUnavailable" ? "unreachable" : "failed" }
    },
    [call]
  )

  const send = useCallback(
    (text: string, photos: readonly ReadyPhoto[], locale: Locale): void => {
      const typedIn: DraftKey = current.current ?? "new"
      const giveBack = (chat: DraftKey) => {
        drafts.write(chat, returnedToDraft(drafts.read(chat), text))
        if (photos.length > 0) drafts.setPhotos(chat, returnedPhotos(drafts.photos(chat), photos))
      }
      if (showing.current?.turn !== undefined) {
        giveBack(typedIn)
        return
      }
      showing.current?.controller.abort()
      drafts.write(typedIn, takenFromDraft(drafts.read(typedIn), text))
      if (photos.length > 0) drafts.setPhotos(typedIn, takenPhotos(drafts.photos(typedIn), photos))
      const key = nextKey.current
      nextKey.current += 2
      scrollTarget.current = key
      const shown: readonly ShownPhoto[] = photos.map(({ key: photo, url }) => ({ _tag: "Local", key: photo, url }))
      // Sent from the field after it came back, it takes the place of the one marked as not sent, and
      // its name too, since the server may have had it after all.
      const before = doubtful.current.get(typedIn)
      const same = before?.text === text && samePhotos(before.photos, photos)
      const messageId = same ? before.messageId : ChatMessageId.make(crypto.randomUUID())
      dispatch({ _tag: "DroppedUnsent", text, photos: shown })
      dispatch({ _tag: "Sent", key, text, photos: shown, ...moment() })
      const mine: Sending = {
        controller: new AbortController(),
        turn: { messageId, key },
        text,
        photos: shown,
        phase: "uploading",
        stopped: false,
        delivered: Promise.resolve()
      }
      showing.current = mine
      const fail = (chat: DraftKey, problem: SendProblem) => {
        if (mine.phase === "posted") doubtful.current.set(chat, { messageId, text, photos })
        giveBack(chat)
        if (showing.current !== mine) return
        showing.current = undefined
        dispatch({ _tag: "NotSent", key: mine.turn.key, problem })
      }
      const deliver = async (id: ChatThreadId): Promise<void> => {
        await stopping.current
        const uploaded =
          photos.length === 0 ? ({ _tag: "Uploaded", ids: [] } as const) : await upload(photos, mine.controller)
        if (uploaded._tag === "Failed") {
          fail(id, uploaded.problem)
          return
        }
        if (mine.controller.signal.aborted) {
          // Stopped before anything was sent.
          fail(id, "failed")
          return
        }
        mine.phase = "posted"
        const taken = () => mine.phase === "taken"
        const got: { refused: SendProblem | undefined } = { refused: undefined }
        const outcome = await call(
          answerTo({ thread: id, id: messageId, text, photos: uploaded.ids, locale }, (event) => {
            if (event._tag === "Failed" && event.reason === "photoGone") got.refused = "photoGone"
            else if (event._tag === "Failed" && event.reason === "threadBusy") got.refused = "busy"
            else {
              mine.phase = "taken"
              if (showing.current === mine) {
                dispatch({ _tag: "Event", key: mine.turn.key + 1, event, at: performance.now() })
              } else {
                mine.controller.abort()
              }
            }
          }),
          mine.controller
        )
        if (got.refused !== undefined) {
          // The server said it has not kept it, so there is no doubt about that.
          mine.phase = "uploading"
          fail(id, got.refused)
          return
        }
        if (outcome._tag === "Ok" || taken()) doubtful.current.delete(id)
        if (outcome._tag === "Err" && !taken()) {
          fail(id, "failed")
          return
        }
        if (showing.current !== mine || outcome._tag === "Interrupted") return
        if (outcome._tag === "Err") {
          thread(id).refreshOnReturn(mine)
          return
        }
        switch (outcome.value) {
          case "over":
            showing.current = undefined
            // The server names a chat from what was said in it.
            reloadThreads()
            return
          case "stored":
            thread(id).refresh(mine, true)
        }
      }
      const stream = async (id: ChatThreadId): Promise<void> => {
        sending.current.set(id, mine)
        mine.delivered = deliver(id)
        await mine.delivered
        if (sending.current.get(id) === mine) sending.current.delete(id)
      }
      if (current.current !== undefined) {
        void stream(current.current)
        return
      }
      void call(withApi((api) => lasting(() => api.createThread))).then((created) => {
        // Another thread was opened while this one was being made, so there is nothing here to update.
        if (current.current !== undefined) {
          giveBack(created._tag === "Ok" ? created.value.id : "new")
          reloadThreads()
          return
        }
        if (created._tag !== "Ok") {
          fail("new", "failed")
          return
        }
        const { id } = created.value
        // What was typed while the chat was being started goes on in it.
        drafts.write(id, drafts.read("new"))
        drafts.write("new", "")
        drafts.setPhotos(id, drafts.photos("new"))
        drafts.setPhotos("new", [])
        current.current = id
        setThreadId(id)
        setHistory("ready")
        reloadThreads()
        void stream(id)
      })
    },
    [call, upload, reloadThreads, drafts, thread]
  )

  const retry = useCallback(
    (key: number, text: string, photos: readonly ShownPhoto[], locale: Locale) => {
      if (showing.current?.turn !== undefined) return
      dispatch({ _tag: "Dropped", key })
      // Only a message sent from this page can fail, so its photos are the draft's own.
      const ready = photos.flatMap((photo): readonly ReadyPhoto[] =>
        photo._tag === "Local" ? [{ _tag: "Ready", key: photo.key, url: photo.url }] : []
      )
      send(text, ready, locale)
    },
    [send]
  )

  const remove = useCallback(
    async (id: ChatThreadId): Promise<boolean> => {
      const outcome = outcomeOf(await run(withApi((api) => api.removeThread(id))))
      const gone = outcome._tag === "Ok" || (outcome._tag === "Err" && outcome.error._tag === "ChatThreadNotFound")
      if (!gone) return false
      sending.current.get(id)?.controller.abort()
      if (current.current === id) {
        leave()
        current.current = undefined
        setThreadId(undefined)
        setHistory("ready")
        dispatch({ _tag: "Loaded", messages: [] })
      }
      reloadThreads()
      return true
    },
    [run, leave, reloadThreads]
  )

  const stop = useCallback(() => {
    const id = current.current
    const mine = showing.current
    if (mine?.turn === undefined) return
    const own = [...sending.current.values()].find((each) => each === mine)
    if (id === undefined || own?.phase === "uploading") {
      // Nothing was sent yet, so it goes back to its draft.
      mine.controller.abort()
      return
    }
    const { key, messageId } = mine.turn
    showing.current = undefined
    dispatch({ _tag: "Cut", key: key + 1, how: "stopped" })
    if (own?.phase !== "posted") mine.controller.abort()
    else own.stopped = true
    stopping.current = call(stopAnswer(id, messageId)).then(async () => {
      if (own?.stopped !== true) return
      // It was still on its way, so the server may have begun after it was told to stop.
      await own.delivered
      if (own.phase === "taken") await call(stopAnswer(id, messageId))
    })
  }, [call])

  const apply = useCallback(
    (key: number, index: number, { action, cardId }: Proposal, description: Description) => {
      const id = current.current
      const report = (event: ProposalSignal) => {
        if (current.current === id) dispatch({ _tag: "ProposalEvent", key, index, event })
      }
      report({ _tag: "Tapped", description })
      const got = { ended: false }
      // The server applies it to its end, whatever becomes of this connection. It is not asked twice:
      // after a cut, the thread's messages tell how it went.
      const followed = withApi((api) =>
        Stream.runForEach(api.apply(action, cardId), (event) =>
          Effect.sync(() => {
            if (event._tag === "Done" || event._tag === "Failed" || event._tag === "Stopped") got.ended = true
            report(event)
          })
        )
      )
      void call(Option.isSome(cardId) ? Effect.raceFirst(followed, nextReturn(staleAfter)) : followed).then(() => {
        if (got.ended) return
        if (id === undefined || Option.isNone(cardId)) report("cut")
        else watchApplying(id)
      })
    },
    [call, watchApplying]
  )

  const undo = useCallback(
    (key: number, checkpointId: AgentCheckpointId) => {
      const thread = current.current
      void undoCheckpoint(checkpointId, (state) => {
        if (current.current === thread) dispatch({ _tag: "UndoChanged", key, checkpointId, undo: state })
      })
    },
    [undoCheckpoint]
  )

  const saveSuggestion = useCallback(
    async (key: number, cardId: ChatCardId): Promise<Option.Option<RecipeId>> => {
      const thread = current.current
      const outcome = outcomeOf(await run(withApi((api) => api.saveSuggestion(cardId))))
      if (outcome._tag !== "Ok") return Option.none()
      if (current.current === thread) {
        const { checkpointId, recipe } = outcome.value
        dispatch({ _tag: "CardSaved", key, cardId, recipeId: recipe.id, checkpointId })
      }
      return Option.some(outcome.value.recipe.id)
    },
    [run]
  )

  const applyPantryPhoto = useCallback(
    async (key: number, cardId: ChatCardId, request: PantryPhotoApplyRequest): Promise<PhotoApplyOutcome> => {
      const thread = current.current
      const outcome = outcomeOf(await run(withApi((api) => api.applyPantryPhoto(cardId, request))))
      if (outcome._tag === "Ok") {
        if (current.current === thread) dispatch({ _tag: "CardApplied", key, cardId, applied: outcome.value })
        return "applied"
      }
      if (outcome._tag !== "Err") return "failed"
      switch (outcome.error._tag) {
        case "PantryPhotoStale":
          return "stale"
        case "PantryPhotoSuperseded":
          return "superseded"
        case "PantryPhotoNotFound":
          return "missing"
        case "PantryFull":
          return "full"
        case "SignInRequired":
        case "HouseholdRequired":
        case "ApiUnavailable":
        case "UnexpectedFailure":
          return "failed"
      }
    },
    [run]
  )

  const applyWeekDraft = useCallback(
    async (key: number, cardId: ChatCardId, request: WeekDraftApplyRequest): Promise<WeekApplyOutcome> => {
      const thread = current.current
      const outcome = outcomeOf(await run(withApi((api) => api.applyWeekDraft(cardId, request))))
      if (outcome._tag === "Ok") {
        if (current.current === thread) dispatch({ _tag: "WeekApplied", key, cardId, applied: outcome.value })
        return "applied"
      }
      if (outcome._tag !== "Err") return "failed"
      switch (outcome.error._tag) {
        case "WeekDraftStale":
          return "stale"
        case "WeekDraftSuperseded":
          return "superseded"
        case "WeekDraftNotFound":
          return "missing"
        case "SignInRequired":
        case "HouseholdRequired":
        case "ApiUnavailable":
        case "UnexpectedFailure":
          return "failed"
      }
    },
    [run]
  )

  const takeScrollTarget = useCallback(() => {
    const target = scrollTarget.current
    scrollTarget.current = undefined
    return target
  }, [])

  const session = useMemo<ChatSession>(
    () => ({
      threads,
      startThread,
      threadId,
      history,
      conversation,
      streaming,
      open,
      reload,
      drafts,
      place,
      send,
      retry,
      remove,
      stop,
      apply,
      undo,
      saveSuggestion,
      applyPantryPhoto,
      applyWeekDraft,
      takeScrollTarget
    }),
    [
      threads,
      startThread,
      threadId,
      history,
      conversation,
      streaming,
      open,
      reload,
      drafts,
      place,
      send,
      retry,
      remove,
      stop,
      apply,
      undo,
      saveSuggestion,
      applyPantryPhoto,
      applyWeekDraft,
      takeScrollTarget
    ]
  )

  return <ChatContext value={session}>{children}</ChatContext>
}

export const useChatSession = (): ChatSession => {
  const session = use(ChatContext)
  // A wiring mistake, not a runtime state.
  if (session === undefined) throw new Error("useChatSession needs a ChatSessionProvider above it")
  return session
}
