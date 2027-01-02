import { ClaudeEffort, type ChefModelSettings } from "@refood/domain"
import { Button, ListGroup, RotateCcw, SegmentedControl } from "@refood/ui"
import { useRef } from "react"
import { outcomeOf } from "../api/remote.ts"
import { useRun } from "../api/Run.tsx"
import { useRemote } from "../api/useRemote.ts"
import { calls } from "../api/WebApi.ts"
import { useNotices } from "../app/Notices.tsx"
import { useI18n } from "../i18n/I18n.tsx"
import { useSession } from "../session/Session.tsx"
import { inForce, modelName, modelOptions, withEffort, withModel } from "./chefModel.ts"

type Write = ReturnType<typeof calls.chooseChefModel>

/**
 * The chef's Claude model and effort, for the whole instance. It is drawn only once the api has
 * answered with the settings, which it does for the people who run the server and no one else, so a
 * failure to read them draws nothing either.
 */
export const ChefSection = () => {
  const { t } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const { markSignedOut } = useSession()
  const { state, reload, replace } = useRemote(calls.chefModel)
  // Writes go one after another, and only the last one's answer is shown, so quick changes of mind
  // are stored in the order they were made.
  const writes = useRef({ last: 0, sent: Promise.resolve() })

  if (state._tag !== "Ready") return null
  const settings = state.value
  const now = inForce(settings)

  const save = (expected: ChefModelSettings, call: Write) => {
    replace(expected)
    const turn = ++writes.current.last
    writes.current.sent = writes.current.sent.then(async () => {
      const outcome = outcomeOf(await run(call))
      if (turn !== writes.current.last) return
      switch (outcome._tag) {
        case "Ok":
          replace(outcome.value)
          return
        case "Err":
          switch (outcome.error._tag) {
            case "SignInRequired":
              markSignedOut()
              return
            case "HouseholdRequired":
            case "ChefModelForbidden":
            case "ChefNotOnClaude":
            case "ApiUnavailable":
            case "UnexpectedFailure":
              notify(t.profile.chefSaveFailed)
              reload()
              return
          }
          return
        case "Interrupted":
          return
      }
    })
  }

  const choose = (choice: ReturnType<typeof withModel>) => {
    save({ ...settings, chosen: choice }, calls.chooseChefModel(choice))
  }

  return (
    <ListGroup heading={t.profile.chef}>
      <div className="flex flex-col gap-4 px-4 py-4">
        <div className="flex flex-col gap-2">
          <span className="text-footnote font-medium text-text-muted">{t.profile.chefModel}</span>
          <SegmentedControl
            label={t.profile.chefModel}
            value={now.model}
            onChange={(model) => {
              choose(withModel(settings, model))
            }}
            wrap={modelOptions(settings.server.model).length > 2}
            options={modelOptions(settings.server.model)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <span className="text-footnote font-medium text-text-muted">{t.profile.chefEffort}</span>
          <SegmentedControl
            label={t.profile.chefEffort}
            value={now.effort}
            onChange={(effort) => {
              choose(withEffort(settings, effort))
            }}
            wrap
            options={ClaudeEffort.literals.map((effort) => ({ value: effort, label: t.profile.chefEfforts[effort] }))}
          />
        </div>
        <p className="text-footnote text-text-muted">{t.profile.chefCost}</p>
      </div>
      {settings.chosen === null ? (
        <p className="px-4 py-3 text-footnote text-text-muted">{t.profile.chefFollowsServer}</p>
      ) : (
        <div className="flex flex-col items-start gap-2 px-4 py-3">
          <p className="text-footnote wrap-anywhere text-text-muted">
            {t.profile.chefServerDefault(
              modelName(settings.server.model),
              t.profile.chefEfforts[settings.server.effort]
            )}
          </p>
          <Button
            variant="secondary"
            icon={RotateCcw}
            onClick={() => {
              save({ ...settings, chosen: null }, calls.resetChefModel)
            }}
          >
            {t.profile.chefUseServerDefault}
          </Button>
        </div>
      )}
    </ListGroup>
  )
}
