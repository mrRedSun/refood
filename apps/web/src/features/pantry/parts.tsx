import { PantryPlace } from "@refood/domain"
import { Button, Chip, CloudOff, cx, Refrigerator, RotateCcw, Search, Skeleton } from "@refood/ui"
import { useEffect, useRef } from "react"
import { EmptyState } from "../../components/EmptyState.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { formatNumber } from "../../i18n/plural.ts"
import type { PantryView } from "./usePantryView.ts"

/** One place at a time, or all of them. */
export const PlaceFilter = ({ view, className }: { readonly view: PantryView; readonly className: string }) => {
  const { t } = useI18n()
  const row = useRef<HTMLDivElement>(null)
  // The chosen place may lie beyond a narrow screen's edge.
  useEffect(() => {
    const chosen = row.current?.querySelector('[aria-pressed="true"]')
    chosen?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [view.place])
  return (
    <div ref={row} role="group" aria-label={t.pantry.filterLabel} className={className}>
      <Chip
        label={t.pantry.allPlaces}
        selected={view.place === undefined}
        onToggle={() => {
          view.filter(undefined)
        }}
      />
      {PantryPlace.literals.map((place) => (
        <Chip
          key={place}
          label={t.pantry.places[place]}
          selected={view.place === place}
          onToggle={(on) => {
            view.filter(on ? place : undefined)
          }}
        />
      ))}
    </div>
  )
}

/** A place's name and how many items it shows. */
export const PlaceHeading = ({
  place,
  count,
  className
}: {
  readonly place: PantryPlace
  readonly count: number
  readonly className?: string
}) => {
  const { t, locale } = useI18n()
  return (
    <h2
      className={cx("flex items-baseline justify-between gap-2 text-footnote font-medium text-text-muted", className)}
    >
      <span>{t.pantry.places[place]}</span>
      <span className="tabular-nums">
        <span aria-hidden="true">{formatNumber(locale, count)}</span>
        <span className="sr-only">{t.pantry.count(count)}</span>
      </span>
    </h2>
  )
}

export const Loading = ({ className }: { readonly className: string }) => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className={className}>
      {[0, 1, 2, 3].map((key) => (
        <Skeleton key={key} className="h-48 w-full rounded-xl" />
      ))}
    </div>
  )
}

export const Failed = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  const homeless = view.state._tag === "Failed" && view.state.error._tag === "HouseholdRequired"
  return (
    <EmptyState
      icon={CloudOff}
      title={homeless ? t.plan.householdNeeded : t.plan.loadFailed}
      hint={homeless ? t.pantry.householdHint : t.signIn.failedHint}
      action={
        <Button variant="secondary" icon={RotateCcw} onClick={view.store.refresh}>
          {t.tryAgain}
        </Button>
      }
    />
  )
}

/** Why there is nothing to list: nothing at home yet, or nothing that matches. */
export const Nothing = ({ view }: { readonly view: PantryView }) => {
  const { t } = useI18n()
  return view.total === 0 ? (
    <EmptyState
      icon={Refrigerator}
      title={t.pantry.emptyTitle}
      hint={t.pantry.emptyHint}
      action={
        <Button variant="secondary" disabled={!view.online} onClick={view.add}>
          {t.pantry.addByHand}
        </Button>
      }
    />
  ) : (
    <EmptyState
      icon={Search}
      title={t.pantry.noneTitle}
      hint={t.pantry.noneHint}
      action={
        <Button variant="secondary" onClick={view.clear}>
          {t.pantry.showAll}
        </Button>
      }
    />
  )
}
