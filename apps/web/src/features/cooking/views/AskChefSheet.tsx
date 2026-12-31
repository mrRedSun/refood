import { AssistantMessage, Composer, Sheet, UserMessage } from "@refood/ui"
import { useRef, useState } from "react"
import { useCall } from "../../../api/useCall.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { askChef, type ChefQuestion, type ChefUnavailable } from "../api/ChefApi.ts"
import { Problem } from "../../recipes/views/shared.tsx"

/** The longest question the server takes. */
const questionLimit = 2000

export interface AskChefSheetProps {
  readonly open: boolean
  readonly onClose: () => void
  /** What the question is about: the revision on screen, the step and the servings. */
  readonly context: Omit<ChefQuestion, "question">
}

interface Turn {
  readonly id: number
  readonly question: string
  readonly answer: string
  readonly state: "streaming" | "done" | ChefUnavailable["reason"] | "tooLong"
}

/** The turns stay while cooking goes on; only the sheet around them opens and closes. */
export const AskChefSheet = ({ open, onClose, context }: AskChefSheetProps) => {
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
    const effect = askChef({ ...context, question }, (piece) => {
      update(id, (turn) => ({ ...turn, answer: turn.answer + piece }))
    })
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
        <p className="text-footnote text-text-muted">{words.intro(context.step + 1)}</p>
        {turns.map((turn) => (
          <div key={turn.id} className="flex flex-col gap-3">
            <UserMessage text={turn.question} />
            <AssistantMessage text={turn.answer} streaming={turn.state === "streaming"} />
            {turn.state === "streaming" || turn.state === "done" ? null : <Problem text={words.failures[turn.state]} />}
          </div>
        ))}
      </div>
    </Sheet>
  )
}
