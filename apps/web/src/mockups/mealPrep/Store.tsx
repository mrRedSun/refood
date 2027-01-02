import { ChevronLeft, cx, Icon, IconButton, Refrigerator, SegmentedControl, Snowflake } from "@refood/ui"
import { useState } from "react"
import { BigAction, BigTick, ChefNote, DishMark } from "./parts.tsx"
import { prepDay, storeItems, type Cold, type StoreItem } from "./sample.ts"
import { useShape, type Go } from "./view.ts"
import { useWords } from "./words.ts"

type Portions = "together" | "apart"

const other: Readonly<Record<Cold, Cold>> = { fridge: "freezer", freezer: "fridge" }

interface Shelf {
  readonly places: Readonly<Record<string, Cold>>
  readonly away: ReadonlySet<string>
  readonly portions: Portions
  readonly tick: (id: string) => void
  readonly move: (item: StoreItem, place: Cold) => void
}

const Row = ({ item, place, shelf }: { readonly item: StoreItem; readonly place: Cold; readonly shelf: Shelf }) => {
  const { w, tx, day } = useWords()
  const date = day(prepDay + item.keeps[place] * 86_400_000)
  const on = shelf.away.has(item.id)
  return (
    <li className={cx("flex flex-col border-b border-border py-2", on && "text-text-muted")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={on}
        onClick={() => {
          shelf.tick(item.id)
        }}
        className="flex min-h-18 w-full cursor-pointer items-center gap-4 py-2 text-left"
      >
        <BigTick on={on} />
        <span className={cx("flex min-w-0 flex-1 flex-col", on && "opacity-60")}>
          <span className="text-step text-text">{tx(item.name)}</span>
          <span className="text-body text-text">
            {tx(item.amount)}, {tx(item.containers[shelf.portions])}
          </span>
          <span className="text-body text-text-muted">{tx(item.use)}</span>
        </span>
        <DishMark dish={item.dish} className={on ? "opacity-60" : ""} />
      </button>
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 pl-13">
        <span className={cx("text-headline", on ? "font-normal text-text-muted" : "text-text")}>
          {item.dish === "schnitzel" ? w.useBy(date) : w.eatBy(date)}
        </span>
        <button
          type="button"
          onClick={() => {
            shelf.move(item, other[place])
          }}
          className={cx(
            "my-1 flex min-h-12 cursor-pointer items-center gap-2 rounded-tall px-4 text-callout font-semibold",
            on ? "text-text-muted" : "bg-surface-muted text-text"
          )}
        >
          <Icon icon={place === "fridge" ? Snowflake : Refrigerator} size={18} />
          {place === "fridge" ? w.toFreezer : w.toFridge}
        </button>
      </div>
      {item.needs === undefined || item.keeps[place] >= item.needs.days ? null : (
        <p
          role="status"
          className="my-1 ml-13 rounded-control bg-warning-soft px-3 py-2 text-callout font-semibold text-on-warning-soft"
        >
          {tx(item.needs.late)}
        </p>
      )}
    </li>
  )
}

/** Putting it all away: two places to stand in front of, and what goes into each. */
export const Store = ({ go }: { readonly go: Go }) => {
  const { w } = useWords()
  const shape = useShape()
  const [places, setPlaces] = useState<Readonly<Record<string, Cold>>>(() =>
    Object.fromEntries(storeItems.map((item) => [item.id, item.place]))
  )
  const [away, setAway] = useState<ReadonlySet<string>>(() => new Set(["schnitzel", "sauce"]))
  const [portions, setPortions] = useState<Portions>("together")
  const shelf: Shelf = {
    places,
    away,
    portions,
    tick: (id) => {
      setAway((all) => {
        const next = new Set(all)
        if (!next.delete(id)) next.add(id)
        return next
      })
    },
    move: (item, place) => {
      setPlaces((all) => ({ ...all, [item.id]: place }))
    }
  }
  const narrow = shape === "phone"
  const gutter = narrow ? "px-5" : "px-8"
  return (
    <div className="flex min-h-dvh flex-col bg-surface">
      <header className={cx("flex flex-wrap items-end justify-between gap-x-10 gap-y-4 pt-6 pb-5", gutter)}>
        <div className="flex min-w-0 flex-[1_1_22rem] flex-col gap-2">
          <div className="flex items-center gap-4">
            <IconButton
              size="lg"
              variant="filled"
              icon={ChevronLeft}
              label={w.back}
              onClick={() => {
                go.to("cook")
              }}
            />
            <h1 className={narrow ? "text-section text-text" : "text-poster text-text"}>{w.storeTitle}</h1>
          </div>
          <p className="text-body text-text-muted">{w.storeHint}</p>
        </div>
        <div className={cx("flex flex-col gap-1.5", narrow ? "w-full" : "w-96")}>
          <p className="text-callout text-text-muted">{w.portions}</p>
          <SegmentedControl
            label={w.portions}
            value={portions}
            options={[
              { value: "together", label: w.portionsTogether },
              { value: "apart", label: w.portionsApart }
            ]}
            onChange={setPortions}
          />
        </div>
      </header>
      <main className={cx("grid flex-1 content-start gap-y-8", gutter, narrow ? "" : "grid-cols-2 gap-x-14")}>
        {(["fridge", "freezer"] as const).map((place) => (
          <section key={place}>
            <h2 className="flex items-center gap-3 border-b-2 border-text pb-2 text-section text-text">
              <Icon icon={place === "fridge" ? Refrigerator : Snowflake} size={26} className="text-accent" />
              {place === "fridge" ? w.fridge : w.freezer}
            </h2>
            <ul>
              {storeItems
                .filter((item) => places[item.id] === place)
                .map((item) => (
                  <Row key={item.id} item={item} place={place} shelf={shelf} />
                ))}
            </ul>
            {place === "freezer" && !narrow ? (
              <div className="pt-5">
                <ChefNote label={w.chefNote}>{w.cool}</ChefNote>
              </div>
            ) : null}
          </section>
        ))}
        {narrow ? <ChefNote label={w.chefNote}>{w.cool}</ChefNote> : null}
      </main>
      <footer className={cx("sticky bottom-0 mt-6 border-t border-border bg-surface pt-3 pb-5", gutter)}>
        <BigAction
          label={w.finish}
          after={w.finishCount(away.size, storeItems.length)}
          className={shape === "wide" ? "ml-auto w-96" : "w-full"}
          onPress={() => {
            go.to("plan")
          }}
        />
      </footer>
    </div>
  )
}
