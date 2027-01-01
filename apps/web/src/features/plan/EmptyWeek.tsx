import { Button, Copy, cx, Plus, Sparkles } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import type { Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { useChatSession } from "../chat/ChatSession.tsx"
import { returnedToDraft } from "../chat/drafts.ts"
import { weekRange } from "./format.ts"
import type { WeekEditor } from "./useWeekEditor.ts"

/** The three ways to start a week that holds nothing. */
export const EmptyWeek = ({
  week,
  editor,
  today,
  className
}: {
  readonly week: Week
  readonly editor: WeekEditor
  /** The day a dish is offered for first: today in this week, Monday otherwise. */
  readonly today: number | undefined
  readonly className?: string
}) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { drafts } = useChatSession()
  return (
    <section
      aria-label={t.plan.emptyTitle}
      className={cx("flex flex-col gap-3 rounded-sheet border border-border bg-surface p-4 shadow-card", className)}
    >
      <div>
        <h2 className="text-headline text-text">{t.plan.emptyTitle}</h2>
        <p className="max-w-prose text-callout text-text-muted">{t.plan.emptyStart}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          icon={Sparkles}
          onClick={() => {
            // Written into the field, not sent: the Member reads it, adds their wishes and sends it.
            drafts.write("new", returnedToDraft(drafts.read("new"), t.plan.askDraft(weekRange(locale, week))))
            void navigate({ to: "/chat" })
          }}
        >
          {t.plan.askChef}
        </Button>
        <Button variant="secondary" icon={Copy} disabled={editor.saving} onClick={editor.copyLastWeek}>
          {t.plan.copyLast}
        </Button>
        <Button
          variant="secondary"
          icon={Plus}
          onClick={() => {
            editor.setTarget({ _tag: "Add", day: today ?? 0, meal: "dinner", choose: true })
          }}
        >
          {t.plan.addDish}
        </Button>
      </div>
    </section>
  )
}
