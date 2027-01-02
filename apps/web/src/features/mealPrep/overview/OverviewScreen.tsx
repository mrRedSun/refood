// A MealPrep's page, before the cooking, in the middle of it, and after.
import type { MealPrepId, MealPrepView } from "@refood/domain"
import {
  Button,
  CalendarDays,
  ChefHat,
  ChevronLeft,
  cx,
  IconButton,
  Refrigerator,
  RotateCcw,
  type IconGlyph
} from "@refood/ui"
import { DesktopScreen, Toolbar } from "../../../components/Toolbar.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import { BigAction } from "../parts.tsx"
import { Loading, LoadFailed } from "../states.tsx"
import { useShape } from "../useShape.ts"
import { Dishes, Equipment, Heading, OverviewSheets, Rhythm, Warnings } from "./parts.tsx"
import { useOverview, type Overview } from "./useOverview.ts"

interface ArrangementProps {
  readonly view: MealPrepView
  readonly overview: Overview
}

interface Aside {
  readonly label: string
  readonly icon: IconGlyph
  readonly run: () => void
}

/** What else can be done, beside the one thing that comes next. */
const useAsides = ({ overview, view }: ArrangementProps): readonly Aside[] => {
  const words = useI18n().t.mealPrep
  const standing = overview.standingOf(view)
  const startOver: Aside = {
    label: words.startOver,
    icon: RotateCcw,
    run: () => {
      overview.askStartOver(standing)
    }
  }
  const change: Aside = {
    label: words.changeWithChef,
    icon: ChefHat,
    run: () => {
      overview.change(view)
    }
  }
  switch (standing._tag) {
    case "Planned":
      return [
        {
          label: words.move,
          icon: CalendarDays,
          run: () => {
            overview.setSheet("move")
          }
        },
        change
      ]
    case "Underway":
      return [startOver, { label: words.putAway, icon: Refrigerator, run: overview.toStore }, change]
    case "Cooked":
      return [startOver]
    case "Ended":
      return standing.left.length === 0 ? [] : [startOver]
  }
}

const Wide = ({ overview, view }: ArrangementProps) => {
  const { t } = useI18n()
  const asides = useAsides({ overview, view })
  const next = overview.nextOf(view, overview.standingOf(view))
  return (
    <DesktopScreen
      body="flow"
      toolbar={
        <Toolbar leading={<IconButton icon={ChevronLeft} label={t.mealPrep.title} onClick={overview.toList} />}>
          <p className="text-title text-text">{t.mealPrep.title}</p>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {asides.map(({ icon, label, run }) => (
              <Button key={label} variant="ghost" icon={icon} disabled={overview.busy} onClick={run}>
                {label}
              </Button>
            ))}
            <Button icon={next.icon} disabled={overview.busy} onClick={next.run}>
              {next.label}
            </Button>
          </div>
        </Toolbar>
      }
    >
      <div className="grid flex-1 grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
        <div className="flex flex-col gap-7 px-5 py-6">
          <Heading view={view} overview={overview} size="text-hero" />
          <Warnings view={view} overview={overview} />
          <Dishes view={view} roomy />
        </div>
        <aside className="flex flex-col gap-9 bg-surface-muted px-6 py-6 xl:px-8">
          <Rhythm view={view} />
          <Equipment view={view} />
        </aside>
      </div>
    </DesktopScreen>
  )
}

const Narrow = ({ overview, view, upright }: ArrangementProps & { readonly upright: boolean }) => {
  const { t } = useI18n()
  const asides = useAsides({ overview, view })
  const next = overview.nextOf(view, overview.standingOf(view))
  const gutter = upright ? "px-10" : "px-5"
  return (
    <div className="flex min-h-dvh flex-col">
      <div className={cx("flex flex-1 flex-col gap-8 pt-[calc(env(safe-area-inset-top)+1rem)] pb-8", gutter)}>
        <div className="flex flex-col gap-4">
          <IconButton
            size="lg"
            variant="filled"
            icon={ChevronLeft}
            label={t.mealPrep.title}
            onClick={overview.toList}
            className="self-start"
          />
          <Heading view={view} overview={overview} size={upright ? "text-poster" : "text-hero"} />
          {asides.length === 0 ? null : (
            <div className="flex flex-wrap gap-2">
              {asides.map(({ icon, label, run }) => (
                <Button key={label} variant="secondary" icon={icon} disabled={overview.busy} onClick={run}>
                  {label}
                </Button>
              ))}
            </div>
          )}
        </div>
        <Warnings view={view} overview={overview} />
        {upright ? (
          <>
            <div className="grid grid-cols-2 gap-12">
              <Rhythm view={view} />
              <Equipment view={view} />
            </div>
            <Dishes view={view} roomy />
          </>
        ) : (
          <>
            <Rhythm view={view} />
            <Dishes view={view} roomy={false} />
            <Equipment view={view} />
          </>
        )}
      </div>
      <div
        data-dock=""
        className={cx(
          "notice-motion sticky bottom-[calc(var(--pill-room,0px)+var(--notice-room,0px))] z-10 bg-linear-to-t from-bg from-60% to-transparent pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          gutter
        )}
      >
        <BigAction label={next.label} icon={next.icon} disabled={overview.busy} onPress={next.run} className="w-full" />
      </div>
    </div>
  )
}

export const OverviewScreen = ({ id }: { readonly id: MealPrepId }) => {
  const overview = useOverview(id)
  const shape = useShape()
  const { state } = overview
  switch (state._tag) {
    case "Loading":
      return <Loading />
    case "Failed":
      return <LoadFailed error={state.error} onRetry={overview.reload} />
    case "Ready":
      return (
        <>
          {shape === "wide" ? (
            <Wide view={state.value} overview={overview} />
          ) : (
            <Narrow view={state.value} overview={overview} upright={shape === "upright"} />
          )}
          <OverviewSheets view={state.value} overview={overview} />
        </>
      )
  }
}
