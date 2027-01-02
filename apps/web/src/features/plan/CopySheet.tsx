import { ListGroup, ListRow, Sheet } from "@refood/ui"
import { useState } from "react"
import { outcomeOf } from "../../api/remote.ts"
import { useRun } from "../../api/Run.tsx"
import type { Week } from "../../api/planApi.ts"
import { withApi } from "../../api/WebApi.ts"
import { useNotices } from "../../app/Notices.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChangeNotice } from "../undo/useChangeNotice.ts"
import { weekRange } from "./format.ts"
import { addWeeks } from "./model/week.ts"

/** Copies the week shown into one of the next four, which must be empty. */
export const CopySheet = ({
  open,
  week,
  onClose,
  onCopied
}: {
  readonly open: boolean
  readonly week: Week
  readonly onClose: () => void
  /** Shows the week that was filled, again after an undo. */
  readonly onCopied: (target: Week) => void
}) => {
  const { t, locale } = useI18n()
  const run = useRun()
  const { notify } = useNotices()
  const changed = useChangeNotice()
  const [copying, setCopying] = useState(false)

  const copy = (target: Week) => {
    if (copying) return
    setCopying(true)
    void run(withApi((api) => api.copyWeek(week, target))).then((exit) => {
      setCopying(false)
      const outcome = outcomeOf(exit)
      if (outcome._tag === "Ok") {
        onClose()
        const { skipped, checkpointId } = outcome.value
        changed(skipped.length === 0 ? t.plan.copied : t.plan.copiedSkipping(skipped.length), checkpointId, () => {
          onCopied(target)
        })
        onCopied(target)
        return
      }
      const tag = outcome._tag === "Err" ? outcome.error._tag : undefined
      notify(
        tag === "WeekNotEmpty" ? t.plan.weekNotEmpty : tag === "PlanNotFound" ? t.plan.nothingToCopy : t.plan.saveFailed
      )
    })
  }

  return (
    <Sheet open={open} onClose={onClose} title={t.plan.copyWeek} closeLabel={t.close}>
      <div className="flex flex-col gap-3">
        <p className="text-callout text-text-muted">{t.plan.copyHint}</p>
        <ListGroup>
          {[1, 2, 3, 4].map((count) => {
            const target = addWeeks(week, count)
            return (
              <ListRow
                key={target}
                title={weekRange(locale, target)}
                onPress={() => {
                  copy(target)
                }}
              />
            )
          })}
        </ListGroup>
      </div>
    </Sheet>
  )
}
