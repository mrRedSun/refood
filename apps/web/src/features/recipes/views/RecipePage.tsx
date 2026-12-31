import type { RecipeContent, Servings } from "@refood/domain"
import {
  ArrowLeft,
  Button,
  CalendarDays,
  cx,
  DishArt,
  Icon,
  IconButton,
  PhotoFoot,
  RoundButton,
  Stepper,
  TimerRing,
  type IconGlyph
} from "@refood/ui"
import { Option } from "effect"
import { useEffect, useState, type ReactNode } from "react"
import { useLayout } from "../../../app/layout.tsx"
import { useI18n } from "../../../i18n/I18n.tsx"
import type { RecipePhoto } from "../api/RecipeApi.ts"
import { Facts } from "../parts/Facts.tsx"
import { IngredientList } from "../parts/IngredientList.tsx"
import { MethodList, useDurationText, useTimerLabels } from "../parts/Method.tsx"
import { Notes } from "../parts/Notes.tsx"
import { TimeLine } from "../parts/TimeLine.tsx"
import { useRunningTimer } from "../parts/timers.tsx"
import { stepId, useChosen, type Chosen } from "../parts/useChosen.ts"

/** A title this long takes a smaller size, or it would fill the photo. */
const isLongTitle = (title: string): boolean => title.length > 48

/** A round button at the top of the page. */
export interface PageAction {
  readonly icon: IconGlyph
  readonly label: string
  readonly run: () => void
  readonly filled?: boolean
  readonly disabled?: boolean
}

/** A Recipe as a page shows it, saved or only suggested. */
export interface RecipePageProps {
  /** The content at the servings on screen, in the language on screen. */
  readonly content: RecipeContent
  /** The servings the Recipe is written for. */
  readonly writtenServings: Servings
  readonly onServings: (servings: number) => void
  readonly photo: Option.Option<RecipePhoto>
  /** Names this Recipe's timers. */
  readonly timerKey: string
  readonly back: { readonly label: string; readonly run: () => void }
  readonly actions: readonly PageAction[]
  readonly plan: PageAction
  /** Starts Cooking Mode. None when there are no steps to cook. */
  readonly cook: Option.Option<() => void>
  readonly busy?: boolean
  /** What happened or is happening: a translation, a save with its Undo. */
  readonly status?: ReactNode
}

/** Whether the window has scrolled past `offset`, for the fade behind the floating buttons. */
const useScrolledPast = (offset: number): boolean => {
  const [past, setPast] = useState(false)
  useEffect(() => {
    const look = () => {
      setPast(window.scrollY > offset)
    }
    look()
    window.addEventListener("scroll", look, { passive: true })
    return () => {
      window.removeEventListener("scroll", look)
    }
  }, [offset])
  return past
}

const useToStep = (chosen: Chosen) => (position: number) => {
  document.getElementById(stepId(chosen.scope, position))?.scrollIntoView({ block: "start" })
}

const Ingredients = ({ page, chosen }: { readonly page: RecipePageProps; readonly chosen: Chosen }) => {
  const { t } = useI18n()
  const words = t.kitchen.recipe
  const { content } = page
  return (
    <section>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
        <h2 className="text-section text-text">{words.ingredients}</h2>
        <Stepper
          value={content.servings}
          min={1}
          max={100}
          valueLabel={t.kitchen.facts.servings(content.servings)}
          decreaseLabel={words.fewer}
          increaseLabel={words.more}
          onChange={page.onServings}
        />
      </div>
      <IngredientList content={content} chosen={chosen} />
    </section>
  )
}

const Method = ({ page, chosen }: { readonly page: RecipePageProps; readonly chosen: Chosen }) => {
  const { t } = useI18n()
  const { content, writtenServings } = page
  return content.steps.length === 0 ? null : (
    <section className="flex min-w-0 flex-col gap-3.5">
      <h2 className="flex min-h-11 items-center text-section text-text">{t.kitchen.recipe.method}</h2>
      <MethodList
        content={content}
        chosen={chosen}
        timerKey={page.timerKey}
        writtenFor={content.servings === writtenServings ? Option.none() : Option.some(writtenServings)}
      />
    </section>
  )
}

const Lead = ({ page, className }: { readonly page: RecipePageProps; readonly className: string }) =>
  page.content.description === undefined ? null : (
    <p lang={page.content.locale} className={cx("max-w-[46ch] break-words", className)}>
      {page.content.description}
    </p>
  )

/** The timer running in this Recipe, for the dock: its ring, what is left and which step it times. */
const DockTimer = ({ page }: { readonly page: RecipePageProps }) => {
  const running = useRunningTimer(`${page.timerKey}:`)
  const labels = useTimerLabels()
  const duration = useDurationText()
  const { t } = useI18n()
  if (running === undefined) return null
  const position = Number(running.rest)
  const step = page.content.steps[position]
  const seconds = Math.round(running.state.durationMs / 1000)
  return (
    <div className="flex min-w-0 flex-1 items-center pl-1.5">
      <TimerRing
        large
        compact
        value={running.state}
        onValueChange={running.change}
        labels={labels(seconds)}
        length={duration(seconds)}
        caption={
          <span lang={page.content.locale} className="truncate text-footnote font-normal text-text-muted">
            {step?.title ?? t.kitchen.cards.stepNumber(position + 1)}
          </span>
        }
      />
    </div>
  )
}

/** The phone's page: the photo edge to edge, everything on one left edge, and a dock. */
const PagePhone = ({ page }: { readonly page: RecipePageProps }) => {
  const { t } = useI18n()
  const chosen = useChosen()
  const toStep = useToStep(chosen)
  const past = useScrolledPast(360)
  const running = useRunningTimer(`${page.timerKey}:`)
  const { content, photo } = page
  return (
    <article className="pb-32">
      <div
        aria-hidden="true"
        className={cx(
          "pointer-events-none fixed inset-x-0 top-0 z-20 h-24 bg-linear-to-b from-bg from-40% to-transparent transition-opacity duration-200",
          past ? "opacity-100" : "opacity-0"
        )}
      />
      <div className="fixed inset-x-0 top-0 z-30 mx-auto flex max-w-lg gap-2.5 px-4 pt-[max(0.875rem,env(safe-area-inset-top))]">
        <RoundButton icon={ArrowLeft} label={page.back.label} onClick={page.back.run} />
        <span className="flex-1" />
        {page.actions.map((action) => (
          <RoundButton
            key={action.label}
            icon={action.icon}
            label={action.label}
            filled={action.filled === true}
            disabled={action.disabled}
            onClick={action.run}
          />
        ))}
      </div>
      <header className="relative isolate flex min-h-[max(20rem,min(28.25rem,62dvh))] flex-col justify-end overflow-hidden text-on-photo">
        {/* The colour stays underneath, so a photo that arrives late never leaves a blank. */}
        <DishArt name={content.title} className="absolute inset-0 -z-20" />
        {Option.match(photo, {
          onNone: () => null,
          onSome: (found) => (
            <img data-hero="photo" src={found.url} alt="" className="absolute inset-0 -z-20 size-full object-cover" />
          )
        })}
        <PhotoFoot shaded={Option.isSome(photo)} className="px-5 pb-5.5">
          <h1
            data-hero="title"
            lang={content.locale}
            className={cx("break-words", isLongTitle(content.title) ? "text-section" : "text-hero")}
          >
            {content.title}
          </h1>
          <Lead page={page} className="mt-2 text-callout opacity-90" />
        </PhotoFoot>
      </header>
      <div className="flex flex-col gap-9 px-5 pt-5">
        <div className="flex flex-col gap-3.5">
          <Facts content={content} />
          <TimeLine content={content} chosen={chosen.chosen} onStep={toStep} />
          {page.status}
        </div>
        <Ingredients page={page} chosen={chosen} />
        <Method page={page} chosen={chosen} />
        <Notes content={content} photo={photo} />
      </div>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-20 h-32 bg-linear-to-t from-bg from-20% to-transparent"
      />
      <div
        data-hero="dock"
        data-dock=""
        className="glass glass-rim fixed inset-x-3 bottom-[max(0.875rem,env(safe-area-inset-bottom))] z-30 mx-auto flex max-w-lg items-center gap-1 rounded-full p-1.5 shadow-floating"
      >
        {running === undefined ? (
          <IconButton
            icon={page.plan.icon}
            label={page.plan.label}
            disabled={page.plan.disabled}
            className="size-13"
            onClick={page.plan.run}
          />
        ) : (
          <DockTimer page={page} />
        )}
        {Option.match(page.cook, {
          onNone: () => (
            <Button size="lg" className="flex-1" disabled={page.plan.disabled} onClick={page.plan.run}>
              {t.kitchen.cards.addToPlan}
            </Button>
          ),
          onSome: (cook) => (
            <Button size="lg" className="flex-1" disabled={page.busy} onClick={cook}>
              {t.kitchen.recipe.cook}
            </Button>
          )
        })}
      </div>
    </article>
  )
}

/**
 * The desktop's page: the title beside the photo, then ingredients that stay in view, the method and
 * the notes side by side, over the whole window.
 */
const PageDesktop = ({ page }: { readonly page: RecipePageProps }) => {
  const { t } = useI18n()
  const chosen = useChosen()
  const toStep = useToStep(chosen)
  const running = useRunningTimer(`${page.timerKey}:`)
  const { content, photo } = page
  return (
    <div className="h-full overflow-y-auto">
      <article className="relative min-h-full">
        <div className="absolute top-5 right-5 left-7 z-20 flex items-center gap-2">
          <Button variant="ghost" icon={ArrowLeft} className="-ml-2" onClick={page.back.run}>
            {page.back.label}
          </Button>
          <span className="flex-1" />
          {/* Planning sits second, ahead of whatever opens the rest. */}
          {[...page.actions.slice(0, 1), { ...page.plan, icon: CalendarDays }, ...page.actions.slice(1)].map(
            (action) => (
              <RoundButton
                key={action.label}
                icon={action.icon}
                label={action.label}
                filled={action.filled === true}
                disabled={action.disabled}
                onClick={action.run}
              />
            )
          )}
          {Option.match(page.cook, {
            onNone: () => null,
            onSome: (cook) => (
              <Button size="lg" className="dense:rounded-full" disabled={page.busy} onClick={cook}>
                {t.kitchen.recipe.cook}
              </Button>
            )
          })}
        </div>
        <header className="grid min-h-96 grid-cols-[minmax(0,1fr)_46%]">
          <div className="flex min-w-0 flex-col justify-end gap-3.5 px-10 pt-24 pb-7">
            <h1
              data-hero="title"
              lang={content.locale}
              className={cx("break-words text-text", isLongTitle(content.title) ? "text-hero" : "text-poster")}
            >
              {content.title}
            </h1>
            <Lead page={page} className="text-body text-text-muted" />
            <Facts content={content} />
            {page.status}
          </div>
          <div className="relative overflow-hidden rounded-bl-sheet [clip-path:inset(0_round_0_0_0_var(--rf-radius-sheet))]">
            <DishArt name={content.title} className="absolute inset-0" />
            {Option.match(photo, {
              onNone: () => null,
              onSome: (found) => (
                <img data-hero="photo" src={found.url} alt="" className="absolute inset-0 size-full object-cover" />
              )
            })}
          </div>
        </header>
        <div className="px-10 pt-5">
          <TimeLine content={content} chosen={chosen.chosen} onStep={toStep} />
        </div>
        <div className="grid grid-cols-[minmax(15rem,17rem)_minmax(0,1fr)] items-start gap-x-8 gap-y-10 px-10 pt-7 pb-16 xl:grid-cols-[19rem_minmax(0,1fr)_13rem] min-[90rem]:grid-cols-[20rem_minmax(0,1fr)_14.75rem] min-[90rem]:gap-x-14">
          <div className="sticky top-6 max-h-[calc(100dvh-6rem)] overflow-y-auto">
            <Ingredients page={page} chosen={chosen} />
          </div>
          <Method page={page} chosen={chosen} />
          <div data-notes="" className="col-start-2 xl:col-start-auto xl:pt-2">
            <Notes content={content} photo={photo} />
          </div>
        </div>
      </article>
      {running === undefined ? null : (
        <div
          data-hero="dock"
          className="glass glass-rim sticky bottom-4 z-20 mr-6 ml-auto flex w-fit items-center gap-3 rounded-full p-2 pr-5 shadow-floating"
        >
          <DockTimer page={page} />
        </div>
      )}
    </div>
  )
}

export const RecipePage = (page: RecipePageProps) => {
  const desktop = useLayout() === "desktop"
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [])
  return desktop ? <PageDesktop page={page} /> : <PagePhone page={page} />
}

/** A quiet line of status under the facts. */
export const StatusLine = ({ children, icon }: { readonly children: ReactNode; readonly icon?: IconGlyph }) => (
  <p className="flex flex-wrap items-center gap-2 text-footnote text-text-muted">
    {icon === undefined ? null : <Icon icon={icon} size={14} />}
    {children}
  </p>
)
