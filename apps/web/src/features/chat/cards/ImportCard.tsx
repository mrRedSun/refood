import type { ImportJobId } from "@refood/domain"
import { Button, Upload } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { Option } from "effect"
import { useReducer } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { followingJob, importReducer, isTerminal } from "../../recipes/model/importing.ts"
import { useImportFollow } from "../../recipes/useImportFollow.ts"
import { failureText, Problem } from "../../recipes/views/shared.tsx"
import { CardFrame } from "./CardFrame.tsx"

/** An import the chef started, followed live to the Recipe it saves. */
export const ImportCard = ({ jobId }: { readonly jobId: ImportJobId }) => {
  const { t } = useI18n()
  const words = t.kitchen.importing
  const navigate = useNavigate()
  const [state, dispatch] = useReducer(importReducer, jobId, followingJob)
  useImportFollow(state, dispatch)
  const progress = state._tag === "Following" || state._tag === "Disconnected" ? state.progress : Option.none()
  const recipeId = Option.flatMap(progress, (current) => current.recipeId)
  const stage = Option.map(progress, (current) => current.stage)
  return (
    <CardFrame icon={Upload} title={t.kitchen.cards.importTitle}>
      <div role="status" aria-live="polite" className="flex flex-col gap-1">
        <p className="text-callout text-text">
          {Option.match(stage, {
            onNone: () => t.chat.importStarted,
            onSome: (current) =>
              current._tag === "Completed" && Option.isNone(recipeId) ? words.finished : words.stages[current._tag]
          })}
        </p>
        {Option.match(stage, {
          onNone: () => null,
          onSome: (current) =>
            current._tag === "Failed" ? (
              <p className="text-callout text-danger">{words.failures[current.reason]}</p>
            ) : current._tag === "NeedsInput" ? (
              <p className="text-callout text-text-muted">{words.asks[current.ask]}</p>
            ) : null
        })}
      </div>
      {state._tag === "Disconnected" ? <Problem text={failureText(t, state.failure)} /> : null}
      <div className="flex flex-wrap gap-2">
        {Option.match(recipeId, {
          onNone: () =>
            Option.exists(progress, isTerminal) ? null : (
              <Button
                variant="secondary"
                onClick={() => {
                  void navigate({ to: "/recipes", search: { job: jobId } })
                }}
              >
                {t.kitchen.library.resumeImport}
              </Button>
            ),
          onSome: (id) => (
            <Button
              onClick={() => {
                void navigate({ to: "/recipes/$recipeId", params: { recipeId: id } })
              }}
            >
              {words.open}
            </Button>
          )
        })}
        {state._tag === "Disconnected" && state.failure._tag !== "ImportGone" ? (
          <Button
            variant="secondary"
            onClick={() => {
              dispatch({ _tag: "Reconnected" })
            }}
          >
            {words.reconnect}
          </Button>
        ) : null}
      </div>
    </CardFrame>
  )
}
