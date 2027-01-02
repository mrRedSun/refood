// What the Plan says about cooking ahead in the week it shows: an offer, or its meal preps.
import type { WeekView } from "@refood/domain"
import { Button, CookingPot, cx } from "@refood/ui"
import { calls } from "../../../api/WebApi.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useChefDraft } from "../../chat/useChefDraft.ts"
import { weekRange } from "../../plan/format.ts"
import { cookingAhead, sessionsOf } from "../model/cookingAhead.ts"
import { weekBand } from "../model/weekBand.ts"
import { useToday } from "../useToday.ts"
import { CookingAheadSection } from "./CookingAhead.tsx"

const Line = ({
  title,
  line,
  action,
  onPress,
  wide
}: {
  readonly title: string
  readonly line: string
  readonly action: string
  readonly onPress: () => void
  readonly wide: boolean
}) => (
  <div className={cx("flex gap-x-6 gap-y-3", wide ? "items-center" : "flex-col md:flex-row md:items-center")}>
    <div className="min-w-0 flex-1">
      <p className="text-title first-letter:uppercase">{title}</p>
      <p className="text-callout">{line}</p>
    </div>
    <Button icon={CookingPot} className="self-start md:self-center" onClick={onPress}>
      {action}
    </Button>
  </div>
)

/** `wide` is the desktop's Plan, where the band runs from edge to edge over the board. */
export const PrepBand = ({ view, wide }: { readonly view: WeekView; readonly wide: boolean }) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const draft = useChefDraft()
  const today = useToday()
  const { state } = useRemote(calls.activeMealPreps)
  // An offer that comes late or not at all leaves the plan as it is.
  if (state._tag !== "Ready") return null
  const band = weekBand(view, state.value, today)
  if (band._tag === "Nothing") return null
  if (band._tag === "Preps") {
    const ahead = cookingAhead(sessionsOf(band.preps, view.weekStart))
    return <CookingAheadSection ahead={ahead} weekStart={view.weekStart} today={today} wide={wide} />
  }
  return (
    <section
      aria-label={words.title}
      className={cx(
        "flex flex-col gap-4 bg-accent-soft text-on-accent-soft",
        wide ? "shrink-0 px-5 py-3" : "px-4 py-5"
      )}
    >
      <Line
        wide={wide}
        title={words.offerTitle}
        line={words.offerLine(band.meals)}
        action={words.plan}
        onPress={() => {
          draft(words.planDraft(weekRange(locale, view.weekStart)))
        }}
      />
    </section>
  )
}
