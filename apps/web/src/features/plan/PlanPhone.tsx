import { Button, ChevronLeft, ChevronRight, Copy, IconButton, SegmentedControl, TopBar } from "@refood/ui"
import { useI18n } from "../../i18n/I18n.tsx"
import { weekRange } from "./format.ts"
import { ShoppingView } from "./ShoppingView.tsx"
import type { PlanView } from "./usePlanView.ts"
import { WeekPlan } from "./WeekPlan.tsx"

export const PlanPhone = ({ plan }: { readonly plan: PlanView }) => {
  const { t, locale } = useI18n()
  const { week, thisWeek, view, show } = plan

  return (
    <div>
      <TopBar
        large
        title={week === thisWeek ? t.plan.title : t.plan.otherWeek}
        trailing={
          <IconButton
            icon={Copy}
            label={t.plan.copyWeek}
            onClick={() => {
              plan.setCopying(true)
            }}
          />
        }
      />
      <div className="flex flex-col gap-3 px-4 pb-4">
        <div className="flex items-center gap-1">
          <IconButton icon={ChevronLeft} label={t.plan.previousWeek} onClick={plan.previous} />
          <p aria-live="polite" className="flex-1 text-center text-callout font-semibold tabular-nums text-text">
            {weekRange(locale, week)}
          </p>
          <IconButton icon={ChevronRight} label={t.plan.nextWeek} onClick={plan.next} />
          <Button
            variant="ghost"
            disabled={week === thisWeek}
            onClick={() => {
              show(thisWeek, view)
            }}
          >
            {t.plan.today}
          </Button>
        </div>
        <SegmentedControl
          label={t.plan.views}
          value={view}
          options={[
            { value: "meals", label: t.plan.planView },
            { value: "shopping", label: t.plan.shoppingView }
          ]}
          onChange={(next) => {
            show(week, next)
          }}
        />
      </div>
      <div className="pb-10">
        {view === "meals" ? <WeekPlan key={plan.key} week={week} /> : <ShoppingView week={week} />}
      </div>
    </div>
  )
}
