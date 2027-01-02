import { AssistantMessage, Button, Composer, Sheet, UserMessage } from "@refood/ui"
import { Effect } from "effect"
import { useRef, useState, type ReactNode } from "react"
import type { AppServices } from "../../../api/Run.tsx"
import { lasting } from "../../../api/lasting.ts"
import { useCall } from "../../../api/useCall.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { ChefUnavailable } from "../api/ChefApi.ts"
import { Problem } from "../../recipes/views/shared.tsx"

/** The longest question the server takes. */
const questionLimit = 2000

export interface AskChefSheetProps {
  readonly open: boolean
  readonly onClose: () => void
  /** Asks about what is on screen. `onText` receives each new piece of the answer. */
  readonly ask: (question: string, onText: (piece: string) => void) => Effect.Effect<void, ChefUnavailable, AppServices>
  /** What the chef sees. */
  readonly intro: string
  /** Said when what is on screen is gone; about a Recipe unless told otherwise. */
  readonly gone?: string
  /** Questions to ask with one tap. */
  readonly asks?: readonly string[]
  /** What else the chef can be opened for. */
  readonly children?: ReactNode
}

/**
 * An answer is not kept anywhere, so after a cut the question is asked again. One that still seems
 * to come gets this long out of sight, since asking again starts it over.
 */
const answerStale = 30_000

interface Turn {
  readonly id: number
  readonly question: string
  readonly answer: string
  readonly state: "streaming" | "done" | ChefUnavailable["reason"] | "tooLong"
}

/** The turns stay while cooking goes on; only the sheet around them opens and closes. */
export const AskChefSheet = ({ open, onClose, ask, intro, gone, asks = [], children }: AskChefSheetProps) => {
  const { t } = useI18n()
  const words = t.kitchen.chef
  const call = useCall()
  const [draft, setDraft] = useState("")
  const [turns, setTurns] = useState<readonly Turn[]>([])
  const controller = useRef<AbortController | undefined>(undefined)
  const count = useRef(0)
  const streaming = turns.at(-1)?.state === "streaming"

  const update = (id: number, change: (turn: Turn) => Turn) => {
    setTurns((current) => current.map((turn) => (turn.id === id ? change(turn) : turn)))
  }

  const send = (question: string) => {
    count.current += 1
    const id = count.current
    if (question.length > questionLimit) {
      setTurns((current) => [...current, { id, question, answer: "", state: "tooLong" }])
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setDraft("")
    setTurns((current) => [...current, { id, question, answer: "", state: "streaming" }])
    const effect = lasting(
      () =>
        Effect.suspend(() => {
          // What came before the cut stays to be read until the new answer begins.
          let begun = false
          return ask(question, (piece) => {
            const before = begun
            begun = true
            update(id, (turn) => ({ ...turn, answer: before ? turn.answer + piece : piece }))
          })
        }),
      { cut: (error) => error.reason === "lost", stale: answerStale }
    )
    void call(effect, abort).then((outcome) => {
      const state =
        outcome._tag !== "Err" ? "done" : outcome.error._tag === "ChefUnavailable" ? outcome.error.reason : "lost"
      update(id, (turn) => ({ ...turn, state }))
    })
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={words.title}
      desktop="panel"
      closeLabel={t.close}
      footer={
        <Composer
          value={draft}
          onValueChange={setDraft}
          onSend={send}
          label={words.label}
          placeholder={words.placeholder}
          sendLabel={words.send}
          streaming={streaming}
          stopLabel={words.stop}
          onStop={() => {
            controller.current?.abort()
          }}
        />
      }
    >
      <div className="flex min-h-40 flex-col gap-4 py-2">
        <p className="text-footnote text-text-muted">{intro}</p>
        {asks.length === 0 || turns.length > 0 ? null : (
          <div className="flex flex-col gap-2">
            {asks.map((question) => (
              <Button
                key={question}
                variant="secondary"
                size="lg"
                onClick={() => {
                  send(question)
                }}
              >
                {question}
              </Button>
            ))}
          </div>
        )}
        {turns.map((turn) => (
          <div key={turn.id} className="flex flex-col gap-3">
            <UserMessage text={turn.question} />
            <AssistantMessage text={turn.answer} streaming={turn.state === "streaming"} />
            {turn.state === "streaming" || turn.state === "done" ? null : (
              <Problem text={turn.state === "notFound" && gone !== undefined ? gone : words.failures[turn.state]} />
            )}
          </div>
        ))}
        {children}
      </div>
    </Sheet>
  )
}
