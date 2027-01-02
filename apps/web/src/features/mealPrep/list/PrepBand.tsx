// What the Plan says about cooking ahead in the week it shows: an offer, or the MealPrep and its day.
import type { MealPrepSummary, WeekView } from "@refood/domain"
import { Button, CookingPot, cx } from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { calls } from "../../../api/WebApi.ts"
import { useRemote } from "../../../api/useRemote.ts"
import { useI18n } from "../../../i18n/I18n.tsx"
import { useChefDraft } from "../../chat/useChefDraft.ts"
import { weekRange } from "../../plan/format.ts"
import { dayInSentence } from "../format.ts"
import { weekBand } from "../model/weekBand.ts"
import { mealPrepPath } from "../paths.ts"
import { useToday } from "../useToday.ts"
import { useStandingText } from "./standing.ts"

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
  const navigate = useNavigate()
  const draft = useChefDraft()
  const today = useToday()
  const standing = useStandingText()
  const { state } = useRemote(calls.activeMealPreps)
  // An offer that comes late or not at all leaves the plan as it is.
  if (state._tag !== "Ready") return null
  const band = weekBand(view, state.value, today)
  if (band._tag === "Nothing") return null
  const open = ({ id }: MealPrepSummary) => {
    void navigate({ to: mealPrepPath, params: { mealPrepId: id } })
  }
  return (
    <section
      aria-label={words.title}
      className={cx(
        "flex flex-col gap-4 bg-accent-soft text-on-accent-soft",
        wide ? "shrink-0 px-5 py-3" : "px-4 py-5"
      )}
    >
      {band._tag === "Offer" ? (
        <Line
          wide={wide}
          title={words.offerTitle}
          line={words.offerLine(band.meals)}
          action={words.plan}
          onPress={() => {
            draft(words.planDraft(weekRange(locale, view.weekStart)))
          }}
        />
      ) : (
        band.preps.map((prep) => (
          <Line
            key={prep.id}
            wide={wide}
            title={words.planned(dayInSentence(locale, prep.cookOn))}
            line={standing(prep)}
            action={words.open}
            onPress={() => {
              open(prep)
            }}
          />
        ))
      )}
    </section>
  )
}
