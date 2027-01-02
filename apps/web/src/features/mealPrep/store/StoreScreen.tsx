// Putting it all away: the places to stand in front of, and what goes into each.
import type { MealPrepId, MealPrepView, PrepPlace } from "@refood/domain"
import {
  Button,
  ChevronLeft,
  cx,
  Icon,
  IconButton,
  Refrigerator,
  SegmentedControl,
  Sheet,
  Snowflake,
  Soup,
  TriangleAlert,
  type IconGlyph
} from "@refood/ui"
import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router"
import { useRef, useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { dayInSentence } from "../format.ts"
import type { StoreRow } from "../model/storing.ts"
import { BigAction, BigTick, ChefNote } from "../parts.tsx"
import { mealPrepPath } from "../paths.ts"
import { Loading, LoadFailed } from "../states.tsx"
import { useAmount } from "../useAmount.ts"
import { useFollowed } from "../useFollowed.ts"
import { useShape } from "../useShape.ts"
import { useStore, type Shelves } from "./useStore.ts"

type Portions = "together" | "apart"

const placeIcon: Readonly<Record<PrepPlace, IconGlyph>> = { fridge: Refrigerator, freezer: Snowflake, pantry: Soup }

const Row = ({
  row,
  shelves,
  portions
}: {
  readonly row: StoreRow
  readonly shelves: Shelves
  readonly portions: Portions
}) => {
  const { t, locale } = useI18n()
  const words = t.mealPrep
  const amount = useAmount()
  const { food, placed } = row
  const containers =
    portions === "apart" ? (food.containers?.apart ?? food.containers?.together) : food.containers?.together
  const dish = food.name === row.dishName ? undefined : row.dishName
  return (
    <li className="flex flex-col border-b border-border py-2">
      <button
        type="button"
        role="checkbox"
        aria-checked={placed}
        onClick={() => {
          shelves.tap(row)
        }}
        className="flex min-h-18 w-full cursor-pointer items-center gap-4 py-2 text-left"
      >
        <BigTick on={placed} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline justify-between gap-4">
            <span className={cx("min-w-0 text-step", placed ? "text-text-muted" : "text-text")}>{food.name}</span>
            <span
              className={cx(
                "shrink-0 text-right text-step font-semibold whitespace-nowrap tabular-nums",
                placed ? "text-text-muted" : "text-text"
              )}
            >
              {amount(row.amount)}
            </span>
          </span>
          {containers === undefined ? null : (
            <span className={cx("text-body", placed ? "text-text-muted" : "text-text")}>{containers}</span>
          )}
          {dish === undefined && food.howToUse === undefined ? null : (
            <span className="text-body text-text-muted">{food.howToUse ?? dish}</span>
          )}
          <span className={cx("text-headline", placed ? "font-normal text-text-muted" : "text-text")}>
            {words.eatBy(dayInSentence(locale, row.keepsUntil))}
          </span>
        </span>
      </button>
      {shelves.isTouched(row) && row.elsewhere.length > 0 ? (
        <div className="flex flex-wrap gap-2 pb-2 pl-13">
          {row.elsewhere.map((place) => (
            <button
              key={place}
              type="button"
              onClick={() => {
                shelves.move(row, place)
              }}
              className="flex min-h-12 cursor-pointer items-center gap-2 rounded-tall bg-surface-muted px-4 text-callout font-semibold text-text active:scale-[0.97]"
            >
              <Icon icon={placeIcon[place]} size={18} />
              {words.moveTo[place]}
            </button>
          ))}
        </div>
      ) : null}
      {row.tooLateFor.length === 0 ? null : (
        <p className="mb-2 ml-13 flex items-start gap-2 rounded-control bg-warning-soft px-3 py-2 text-callout font-semibold text-on-warning-soft">
          <Icon icon={TriangleAlert} size={18} className="mt-0.5 shrink-0" />
          {words.tooLate(
            [...new Set(row.tooLateFor.map(({ date }) => date))].map((date) => dayInSentence(locale, date)).join("; ")
          )}
        </p>
      )}
    </li>
  )
}

const Finish = ({ shelves }: { readonly shelves: Shelves }) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const close = () => {
    shelves.setAsking(false)
  }
  return (
    <Sheet open={shelves.asking} onClose={close} title={words.finishEarly} closeLabel={t.close}>
      <div className="flex flex-col gap-5 pb-4">
        <p className="text-body text-text">{words.finishEarlyText(shelves.left.join(", "))}</p>
        <div className="grid grid-cols-2 gap-3">
          <Button size="lg" variant="secondary" onClick={close}>
            {words.finishKeep}
          </Button>
          <Button size="lg" onClick={shelves.finish}>
            {words.finish}
          </Button>
        </div>
      </div>
    </Sheet>
  )
}

const Away = ({
  view,
  onFinishing,
  onBack
}: {
  readonly view: MealPrepView
  readonly onFinishing: (on: boolean) => void
  readonly onBack: () => void
}) => {
  const { t } = useI18n()
  const words = t.mealPrep
  const shape = useShape()
  const shelves = useStore(view, onFinishing)
  const [portions, setPortions] = useState<Portions>("together")
  const narrow = shape === "phone"
  const gutter = narrow ? "px-5" : "px-8"
  return (
    <div className="canvas notice-motion flex min-h-dvh flex-col bg-surface pb-[var(--notice-room,0px)]">
      <header
        className={cx(
          "flex flex-wrap items-end justify-between gap-x-10 gap-y-4 pt-[calc(env(safe-area-inset-top)+1.25rem)] pb-5",
          gutter
        )}
      >
        <div className="flex min-w-0 flex-[1_1_22rem] flex-col gap-2">
          <div className="flex items-center gap-4">
            <IconButton size="lg" variant="filled" icon={ChevronLeft} label={words.back} onClick={onBack} />
            <h1 className={cx("text-text", narrow ? "text-section" : "text-poster")}>{words.storeTitle}</h1>
          </div>
          <p className="text-body text-text-muted">{words.storeHint}</p>
        </div>
        {shelves.hasContainers ? (
          <div className={cx("flex flex-col gap-1.5", narrow ? "w-full" : "w-96")}>
            <p className="text-callout text-text-muted">{words.containers}</p>
            <SegmentedControl
              label={words.containers}
              value={portions}
              options={[
                { value: "together", label: words.together },
                { value: "apart", label: words.apart }
              ]}
              onChange={setPortions}
            />
          </div>
        ) : null}
      </header>
      <main
        className={cx(
          "grid flex-1 content-start gap-y-8",
          gutter,
          !narrow && shelves.shelves.length > 1 && "grid-cols-2 gap-x-14"
        )}
      >
        {shelves.shelves.map(({ place, rows }) => (
          <section key={place} aria-label={words.places[place]}>
            <h2 className="flex items-center gap-3 border-b-2 border-text pb-2 text-section text-text">
              <Icon icon={placeIcon[place]} size={26} className="text-accent" />
              {words.places[place]}
            </h2>
            <ul>
              {rows.map((row) => (
                <Row key={shelves.keyOf(row)} row={row} shelves={shelves} portions={portions} />
              ))}
            </ul>
          </section>
        ))}
        <div className="col-span-full">
          <ChefNote>{words.cool}</ChefNote>
        </div>
      </main>
      <footer
        data-dock=""
        className={cx(
          "notice-motion sticky bottom-[calc(var(--pill-room,0px)+var(--notice-room,0px))] z-10 mt-6 flex border-t border-border bg-surface pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]",
          gutter
        )}
      >
        <BigAction
          label={words.finish}
          after={words.finishCount(shelves.done, shelves.total)}
          disabled={shelves.busy}
          className={shape === "wide" ? "ml-auto w-96" : "w-full"}
          onPress={shelves.askFinish}
        />
      </footer>
      <Finish shelves={shelves} />
    </div>
  )
}

export const StoreScreen = ({ id }: { readonly id: MealPrepId }) => {
  const navigate = useNavigate()
  const router = useRouter()
  const canGoBack = useCanGoBack()
  const finishing = useRef(false)
  const toPage = () => {
    void navigate({ to: mealPrepPath, params: { mealPrepId: id }, replace: true })
  }
  const followed = useFollowed(id, () => {
    if (!finishing.current) toPage()
  })
  switch (followed._tag) {
    case "Opening":
      return <Loading />
    case "Failed":
      return <LoadFailed error={followed.error} onRetry={toPage} />
    case "Ready":
      return (
        <Away
          view={followed.view}
          onFinishing={(on) => {
            finishing.current = on
          }}
          onBack={() => {
            if (canGoBack) router.history.back()
            else toPage()
          }}
        />
      )
  }
}
