import type {
  AgentCheckpointId,
  AgentEvent,
  ChatCardId,
  ChatThread,
  ChatThreadId,
  Locale,
  MemberId,
  ProposedAction,
  RecipeId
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
import type { TurnStream } from "../../api/chatApi.ts"
import { outcomeOf } from "../../api/remote.ts"
import { useRemote, type RemoteHandle } from "../../api/useRemote.ts"
import { useLookForPhotos } from "../../api/useLookForPhotos.ts"
import { useRun } from "../../api/Run.tsx"
import { calls, withApi, type WebApiShape } from "../../api/WebApi.ts"
import type { Place } from "./place.ts"
import { usePlace } from "./usePlace.ts"
import { useUndo } from "../undo/useUndo.ts"
import { createDraftStore, returnedToDraft, takenFromDraft, type DraftKey, type DraftStore } from "./drafts.ts"
import type { Description } from "./proposal.ts"
import { cardsWithoutPhoto, conversationReducer, isStreaming, type Conversation, type ProposalSignal } from "./turn.ts"

export type History = "ready" | "loading" | "failed"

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
  /** Shows a thread, loading what was said in it. Stops a turn still streaming in another. */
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
  readonly send: (text: string, locale: Locale) => void
  /** Sends a message that could not be sent once more. */
  readonly retry: (key: number, text: string, locale: Locale) => void
  readonly stop: () => void
  readonly apply: (key: number, index: number, action: ProposedAction, description: Description) => void
  readonly undo: (key: number, checkpointId: AgentCheckpointId) => void
  /** Saves a suggested Recipe from its card, answering with the Recipe. None when it could not be saved. */
  readonly saveSuggestion: (key: number, cardId: ChatCardId) => Promise<Option.Option<RecipeId>>
  /** The entry to bring into view once, after the Member sends. Replies never move the scroll. */
  readonly takeScrollTarget: () => number | undefined
}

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
  const turnAbort = useRef<AbortController | undefined>(undefined)
  // Set from the tap until the reply's stream ends, so one turn runs at a time.
  const running = useRef(false)
  const loadFailed = useRef(false)

  useEffect(
    () => () => {
      turnAbort.current?.abort()
    },
    []
  )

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

  const load = useCallback(
    (id: ChatThreadId) => {
      loadFailed.current = false
      turnAbort.current?.abort()
      current.current = id
      setThreadId(id)
      setHistory("loading")
      dispatch({ _tag: "Loaded", messages: [] })
      void run(withApi((api) => api.messages(id))).then((exit) => {
        if (current.current !== id) return
        const outcome = outcomeOf(exit)
        if (outcome._tag === "Ok") {
          nextKey.current = outcome.value.length
          dispatch({ _tag: "Loaded", messages: outcome.value })
          setHistory("ready")
        } else {
          loadFailed.current = true
          setHistory("failed")
        }
      })
    },
    [run]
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

  /** Runs one streamed call, handing over each event. Resolves with how the stream ended. */
  const consume = useCallback(
    async (stream: (api: WebApiShape) => TurnStream, onEvent: (event: AgentEvent) => void, signal: AbortSignal) => {
      const exit = await run(
        withApi((api) =>
          Stream.runForEach(stream(api), (event) =>
            Effect.sync(() => {
              onEvent(event)
            })
          )
        ),
        { signal }
      )
      // A stream that ended without `Done` or `Failed` was cut; the reducer ignores this otherwise.
      return signal.aborted && outcomeOf(exit)._tag === "Interrupted" ? "stopped" : "connectionLost"
    },
    [run]
  )

  const send = useCallback(
    (text: string, locale: Locale): void => {
      const typedIn: DraftKey = current.current ?? "new"
      const giveBack = (chat: DraftKey) => {
        drafts.write(chat, returnedToDraft(drafts.read(chat), text))
      }
      if (running.current) {
        giveBack(typedIn)
        return
      }
      running.current = true
      drafts.write(typedIn, takenFromDraft(drafts.read(typedIn), text))
      const key = nextKey.current
      nextKey.current += 2
      scrollTarget.current = key
      // The clock and the chance are read here, so the reducer stays pure.
      const seed = Math.floor(Math.random() * 4_294_967_296)
      // Sent from the field after it came back, it takes the place of the one marked as not sent.
      dispatch({ _tag: "DroppedUnsent", text })
      dispatch({ _tag: "Sent", key, text, at: performance.now(), seed })
      const controller = new AbortController()
      turnAbort.current = controller
      const stream = (thread: ChatThreadId) => {
        let answered = false
        void consume(
          (api) => api.turn(thread, text, locale),
          (event) => {
            answered = true
            if (current.current === thread) dispatch({ _tag: "Event", key: key + 1, event, at: performance.now() })
          },
          controller.signal
        ).then((how) => {
          running.current = false
          const notSent = how === "connectionLost" && !answered
          if (notSent) giveBack(thread)
          if (current.current !== thread) return
          if (notSent) dispatch({ _tag: "NotSent", key })
          else dispatch({ _tag: "Cut", key: key + 1, how })
          // The server names a chat from what was said in it.
          reloadThreads()
        })
      }
      if (current.current !== undefined) {
        stream(current.current)
        return
      }
      void run(withApi((api) => api.createThread)).then((exit) => {
        const created = outcomeOf(exit)
        // Another thread was opened while this one was being made, so there is nothing here to update.
        if (current.current !== undefined) {
          running.current = false
          giveBack(created._tag === "Ok" ? created.value.id : "new")
          reloadThreads()
          return
        }
        if (created._tag !== "Ok") {
          running.current = false
          giveBack("new")
          dispatch({ _tag: "NotSent", key })
          return
        }
        const { id } = created.value
        // What was typed while the chat was being started goes on in it.
        drafts.write(id, drafts.read("new"))
        drafts.write("new", "")
        current.current = id
        setThreadId(id)
        setHistory("ready")
        reloadThreads()
        stream(id)
      })
    },
    [run, consume, reloadThreads, drafts]
  )

  const retry = useCallback(
    (key: number, text: string, locale: Locale) => {
      if (running.current) return
      dispatch({ _tag: "Dropped", key })
      send(text, locale)
    },
    [send]
  )

  const stop = useCallback(() => {
    turnAbort.current?.abort()
  }, [])

  const apply = useCallback(
    (key: number, index: number, action: ProposedAction, description: Description) => {
      const thread = current.current
      const report = (event: ProposalSignal) => {
        if (current.current === thread) dispatch({ _tag: "ProposalEvent", key, index, event })
      }
      report({ _tag: "Tapped", description })
      // Not tied to the chat's abort: a tapped change runs to its end.
      void consume((api) => api.apply(action), report, new AbortController().signal).then(() => {
        report("cut")
      })
    },
    [consume]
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
      stop,
      apply,
      undo,
      saveSuggestion,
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
      stop,
      apply,
      undo,
      saveSuggestion,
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
