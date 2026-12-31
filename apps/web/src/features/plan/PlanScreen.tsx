import { Button, ChevronLeft, ChevronRight, Copy, IconButton, SegmentedControl, TopBar } from "@refood/ui"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { useState } from "react"
import type { Week } from "../../api/planContract.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { CopySheet } from "./CopySheet.tsx"
import { weekRange } from "./format.ts"
import { ShoppingView } from "./ShoppingView.tsx"
import { WeekPlan } from "./WeekPlan.tsx"
import { addWeeks, weekOf } from "./week.ts"

export const PlanScreen = () => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const search = useSearch({ from: "/plan" })
  const thisWeek = weekOf(new Date())
  const week = search.week ?? thisWeek
  const view = search.view === "shopping" ? "shopping" : "meals"
  const [copying, setCopying] = useState(false)
  // Bumped to load a week again after something outside it changed it.
  const [revision, setRevision] = useState(0)

  const show = (next: Week, nextView: "meals" | "shopping") => {
    void navigate({
      to: "/plan",
      search: {
        ...(next === thisWeek ? {} : { week: next }),
        ...(nextView === "shopping" ? { view: "shopping" as const } : {})
      }
    })
  }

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
              setCopying(true)
            }}
          />
        }
      />
      <div className="flex flex-col gap-3 px-4 pb-4">
        <div className="flex items-center gap-1">
          <IconButton
            icon={ChevronLeft}
            label={t.plan.previousWeek}
            onClick={() => {
              show(addWeeks(week, -1), view)
            }}
          />
          <p aria-live="polite" className="flex-1 text-center text-callout font-semibold tabular-nums text-text">
            {weekRange(locale, week)}
          </p>
          <IconButton
            icon={ChevronRight}
            label={t.plan.nextWeek}
            onClick={() => {
              show(addWeeks(week, 1), view)
            }}
          />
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
        {view === "meals" ? <WeekPlan key={`${week}:${String(revision)}`} week={week} /> : <ShoppingView week={week} />}
      </div>
      <CopySheet
        open={copying}
        week={week}
        onClose={() => {
          setCopying(false)
        }}
        onCopied={(target) => {
          setRevision((current) => current + 1)
          show(target, "meals")
        }}
      />
    </div>
  )
}
