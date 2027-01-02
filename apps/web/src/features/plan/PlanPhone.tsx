import {
  Button,
  ChevronLeft,
  ChevronRight,
  Copy,
  CookingPot,
  IconButton,
  Refrigerator,
  SegmentedControl,
  type MenuItem
} from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { useRef, useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { mealPrepsPath } from "../mealPrep/paths.ts"
import { weekRange } from "./format.ts"
import { MoreButton } from "./MoreButton.tsx"
import { ShoppingView } from "./ShoppingView.tsx"
import type { PlanView } from "./usePlanView.ts"
import { WeekPlan } from "./WeekPlan.tsx"

export const PlanPhone = ({ plan }: { readonly plan: PlanView }) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const { week, thisWeek, view, show } = plan
  const header = useRef<HTMLElement>(null)
  const [strip, setStrip] = useState<HTMLElement | null>(null)
  const [batching, setBatching] = useState(false)

  const actions: readonly MenuItem[] = [
    {
      label: t.mealPrep.title,
      icon: Refrigerator,
      onSelect: () => {
        void navigate({ to: mealPrepsPath })
      }
    },
    {
      label: t.plan.copyWeek,
      icon: Copy,
      onSelect: () => {
        plan.setCopying(true)
      }
    },
    ...(view === "meals"
      ? [
          {
            label: t.plan.batchAdd,
            icon: CookingPot,
            onSelect: () => {
              setBatching(true)
            }
          }
        ]
      : [])
  ]

  return (
    <div>
      <header
        ref={header}
        className="glass sticky top-0 z-20 flex flex-col gap-2 border-b border-border-glass px-4 pt-[calc(env(safe-area-inset-top)+0.5rem)] pb-2"
      >
        <div className="flex items-center">
          <div className="min-w-0 flex-1">
            {/* Another week leaves less room, beside the way back to this one. */}
            <h1 className="truncate text-title text-text">{week === thisWeek ? t.plan.title : t.tabs.plan}</h1>
            <p aria-live="polite" className="text-footnote tabular-nums text-text-muted">
              {weekRange(locale, week)}
            </p>
          </div>
          {week === thisWeek ? null : (
            <Button
              variant="ghost"
              onClick={() => {
                show(thisWeek, view)
              }}
            >
              {t.plan.today}
            </Button>
          )}
          <IconButton icon={ChevronLeft} label={t.plan.previousWeek} onClick={plan.previous} />
          <IconButton icon={ChevronRight} label={t.plan.nextWeek} onClick={plan.next} />
          <MoreButton label={t.plan.weekActions} items={actions} />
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
        {/* As tall as the strip before it is there, so the page opens at the right place. */}
        {view === "meals" ? <div ref={setStrip} className="h-14" /> : null}
      </header>
      <div className="pt-3 pb-10">
        {view === "meals" ? (
          <WeekPlan
            key={plan.key}
            week={week}
            header={header}
            strip={strip}
            batch={{ open: batching, setOpen: setBatching }}
            person={plan.person}
            onPerson={plan.setPerson}
          />
        ) : (
          <ShoppingView week={week} />
        )}
      </div>
    </div>
  )
}
