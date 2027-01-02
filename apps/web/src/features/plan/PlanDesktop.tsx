import type { MemberId } from "@refood/domain"
import {
  Button,
  ChevronLeft,
  ChevronRight,
  CloudOff,
  Copy,
  CookingPot,
  cx,
  Refrigerator,
  IconButton,
  RotateCcw,
  SegmentedControl,
  ShoppingBasket,
  Skeleton,
  X
} from "@refood/ui"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useState } from "react"
import type { Week } from "../../api/planApi.ts"
import { useVast } from "../../app/layout.tsx"
import { EmptyState } from "../../components/EmptyState.tsx"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { useI18n } from "../../i18n/I18n.tsx"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { PrepBand } from "../mealPrep/list/PrepBand.tsx"
import { mealPrepsPath } from "../mealPrep/paths.ts"
import { weekRange } from "./format.ts"
import { WeekDialogs } from "./parts.tsx"
import { PeopleProvider, PersonFilter, viewFor } from "./people.tsx"
import type { Carried } from "./placing.ts"
import { RecipePicker } from "./RecipePicker.tsx"
import { ShoppingView } from "./ShoppingView.tsx"
import type { PlanView } from "./usePlanView.ts"
import { useWeek } from "./useWeek.ts"
import { useWeekEditor } from "./useWeekEditor.ts"
import { WeekBoard } from "./WeekBoard.tsx"

type PanelTab = "shopping" | "recipes"

const BoardLoading = () => {
  const { t } = useI18n()
  return (
    <div role="status" aria-label={t.loading} className="grid grid-cols-7 gap-1.5 px-5 py-3">
      {Array.from({ length: 28 }, (_, index) => (
        <Skeleton key={index} className="h-18 w-full rounded-lg" />
      ))}
    </div>
  )
}

interface WeekProps {
  readonly week: Week
  readonly person: MemberId | undefined
  readonly onPerson: (person: MemberId | undefined) => void
  readonly panel: boolean
  readonly initialTab: PanelTab
  readonly batching: boolean
  readonly onBatchingChange: (open: boolean) => void
  readonly onClosePanel: () => void
}

const DesktopWeek = ({
  week,
  person,
  onPerson,
  panel,
  initialTab,
  batching,
  onBatchingChange,
  onClosePanel
}: WeekProps) => {
  const { t } = useI18n()
  const vast = useVast()
  const { view, recipes, retry } = useWeek(week)
  const { state: active } = useRemote(calls.activeMealPreps)
  const preps = active._tag === "Ready" ? active.value : undefined
  const editor = useWeekEditor(week, view.reload, { open: batching, setOpen: onBatchingChange })
  const [picked, setPicked] = useState<Carried | undefined>(undefined)
  const [dragged, setDragged] = useState<Carried | undefined>(undefined)
  const [tab, setTab] = useState<PanelTab>(initialTab)

  useEffect(() => {
    if (picked === undefined) return
    const cancel = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPicked(undefined)
    }
    window.addEventListener("keydown", cancel)
    return () => {
      window.removeEventListener("keydown", cancel)
    }
  }, [picked])

  const board = () => {
    if (view.state._tag === "Failed" || recipes.state._tag === "Failed") {
      const homeless = view.state._tag === "Failed" && view.state.error._tag === "HouseholdRequired"
      return (
        <EmptyState
          icon={CloudOff}
          title={homeless ? t.plan.householdNeeded : t.plan.loadFailed}
          hint={homeless ? t.plan.emptyHint : t.signIn.failedHint}
          action={
            <Button variant="secondary" icon={RotateCcw} onClick={retry}>
              {t.tryAgain}
            </Button>
          }
        />
      )
    }
    if (view.state._tag === "Loading" || recipes.state._tag === "Loading") return <BoardLoading />
    return (
      // The column owns the space between its blocks, whichever of them are there.
      <div className="flex min-h-0 flex-1 flex-col gap-3 pt-3">
        <PersonFilter value={person} onChange={onPerson} className="shrink-0 px-5" />
        <PrepBand view={view.state.value} preps={preps} wide />
        <WeekBoard
          week={week}
          view={viewFor(view.state.value, person)}
          recipes={recipes.state.value}
          preps={preps ?? []}
          editor={editor}
          picked={picked}
          dragged={dragged}
          onDrag={setDragged}
          onPlaced={() => {
            setPicked(undefined)
            setDragged(undefined)
          }}
        />
      </div>
    )
  }

  const picker =
    recipes.state._tag === "Ready" ? (
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        <p className="px-1 text-caption text-text-muted">{t.desktop.dragHint}</p>
        <RecipePicker
          fill
          recipes={recipes.state.value}
          selected={picked?._tag === "Recipe" ? picked.recipeId : undefined}
          onSelect={(recipe) => {
            setPicked({
              _tag: "Recipe",
              recipeId: recipe.id,
              title: recipe.content.title,
              servings: recipe.content.servings
            })
          }}
          drag={{
            start: (recipe) => {
              setDragged({
                _tag: "Recipe",
                recipeId: recipe.id,
                title: recipe.content.title,
                servings: recipe.content.servings
              })
            },
            end: () => {
              setDragged(undefined)
            }
          }}
        />
      </div>
    ) : (
      <div className="p-3">
        <Skeleton className="h-40 w-full rounded-lg" />
      </div>
    )

  const shopping = (
    <div className="min-h-0 flex-1 overflow-y-auto py-3">
      <ShoppingView week={week} />
    </div>
  )

  const panelClass = "flex min-h-0 flex-col border-l border-border"

  return (
    <PeopleProvider people={view.state._tag === "Ready" ? view.state.value.people : []}>
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          {picked === undefined ? null : (
            <div role="status" className="flex items-center gap-3 bg-accent-soft px-5 py-1.5 text-on-accent-soft">
              <span className="min-w-0 flex-1 truncate text-callout">{t.desktop.placing(picked.title)}</span>
              <Button
                variant="ghost"
                icon={X}
                onClick={() => {
                  setPicked(undefined)
                }}
              >
                {t.desktop.cancel}
              </Button>
            </div>
          )}
          {board()}
        </div>
        {!panel ? null : vast ? (
          <>
            <aside aria-label={t.recipes.title} className={cx(panelClass, "w-72 shrink-0 bg-surface")}>
              <h2 className="px-4 pt-3 text-headline text-text">{t.recipes.title}</h2>
              {picker}
            </aside>
            <aside aria-label={t.shopping.list} className={cx(panelClass, "w-96 shrink-0 bg-surface")}>
              {shopping}
            </aside>
          </>
        ) : (
          <aside
            aria-label={t.desktop.planPanel}
            className={cx(
              panelClass,
              "absolute inset-y-0 right-0 z-30 w-80 max-xl:glass-strong max-xl:shadow-popover xl:static xl:w-72 xl:bg-surface 2xl:w-80"
            )}
          >
            <div className="flex items-center gap-2 px-3 pt-3">
              <SegmentedControl
                className="min-w-0 flex-1"
                label={t.desktop.planPanel}
                value={tab}
                options={[
                  { value: "shopping", label: t.plan.shoppingView },
                  { value: "recipes", label: t.recipes.title }
                ]}
                onChange={setTab}
              />
              <IconButton icon={X} label={t.desktop.hidePanel} onClick={onClosePanel} />
            </div>
            {tab === "shopping" ? shopping : picker}
          </aside>
        )}
        <WeekDialogs
          week={week}
          recipes={recipes.state._tag === "Ready" ? recipes.state.value : []}
          dishes={view.state._tag === "Ready" ? view.state.value.slots : []}
          editor={editor}
        />
      </div>
    </PeopleProvider>
  )
}

export const PlanDesktop = ({ plan }: { readonly plan: PlanView }) => {
  const { t, locale } = useI18n()
  const navigate = useNavigate()
  const vast = useVast()
  const [chosen, setChosen] = useState<boolean | undefined>(undefined)
  // The week has the window to itself unless it is wide enough for both, or shopping was asked for.
  const panel = chosen ?? (vast || plan.view === "shopping")
  const [batching, setBatching] = useState(false)
  // Named by their icons alone until the window is wide enough for the words.
  const weekActions = [
    {
      icon: Copy,
      label: t.plan.copyWeek,
      act: () => {
        plan.setCopying(true)
      }
    },
    {
      icon: CookingPot,
      label: t.plan.batchAdd,
      act: () => {
        setBatching(true)
      }
    }
  ]
  const { week, thisWeek, view, show } = plan

  return (
    <DesktopScreen
      toolbar={
        <Toolbar title={week === thisWeek ? t.plan.title : t.plan.otherWeek}>
          <div className="flex items-center gap-1">
            <IconButton icon={ChevronLeft} label={t.plan.previousWeek} onClick={plan.previous} />
            <p aria-live="polite" className="min-w-36 text-center text-callout font-semibold tabular-nums text-text">
              {weekRange(locale, week)}
            </p>
            <IconButton icon={ChevronRight} label={t.plan.nextWeek} onClick={plan.next} />
            <Button
              variant="secondary"
              disabled={week === thisWeek}
              onClick={() => {
                show(thisWeek, view)
              }}
            >
              {t.plan.today}
            </Button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="ghost"
              icon={Refrigerator}
              onClick={() => {
                void navigate({ to: mealPrepsPath })
              }}
            >
              {t.mealPrep.title}
            </Button>
            {weekActions.map(({ icon, label, act }) =>
              vast ? (
                <Button key={label} variant="ghost" icon={icon} onClick={act}>
                  {label}
                </Button>
              ) : (
                <IconButton key={label} icon={icon} label={label} onClick={act} />
              )
            )}
            {panel ? null : (
              <Button
                variant="secondary"
                icon={ShoppingBasket}
                onClick={() => {
                  setChosen(true)
                }}
              >
                {t.desktop.planPanel}
              </Button>
            )}
          </div>
        </Toolbar>
      }
    >
      <DesktopWeek
        key={plan.key}
        week={week}
        person={plan.person}
        onPerson={plan.setPerson}
        panel={panel}
        initialTab="shopping"
        batching={batching}
        onBatchingChange={setBatching}
        onClosePanel={() => {
          setChosen(false)
        }}
      />
    </DesktopScreen>
  )
}
