import {
  BookOpen,
  Button,
  CalendarDays,
  cx,
  Icon,
  Refrigerator,
  Sheet,
  Snowflake,
  Wheat,
  type IconGlyph
} from "@refood/ui"
import { useState } from "react"
import { DesktopScreen, Toolbar } from "../../components/Toolbar.tsx"
import { Frame } from "./frame.tsx"
import { DishMark, StateMark } from "./parts.tsx"
import { pantry, prepDay, type PantryFood } from "./sample.ts"
import { useShape, type Go } from "./view.ts"
import { useWords } from "./words.ts"

type Where = keyof typeof pantry
const places = ["fridge", "freezer", "cupboard"] as const satisfies readonly Where[]
const signs: Readonly<Record<Where, IconGlyph>> = { fridge: Refrigerator, freezer: Snowflake, cupboard: Wheat }

/** One cooked food in full: what it is, how long it keeps, what it is for, and how to use it. */
const Detail = ({ food, place }: { readonly food: PantryFood; readonly place: Where }) => {
  const { w, tx, longDay } = useWords()
  if (food.made === undefined) return null
  const { made } = food
  return (
    <div className="flex flex-col gap-6">
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-body">
        {[
          [w.amount, tx(food.amount)],
          [w.place, w[place]],
          [w.made, longDay(prepDay)],
          [w.keeps, longDay(made.keepsUntil)],
          [w.planned, made.reserved === undefined ? w.free : tx(made.reserved)]
        ].map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-text-muted">{name}</dt>
            <dd className="text-text first-letter:uppercase">{value}</dd>
          </div>
        ))}
      </dl>
      <div>
        <h3 className="flex items-center gap-2 text-headline text-text">
          <StateMark state={made.state} />
          {w.states[made.state]}
        </h3>
        <p className="mt-1.5 text-body text-text">{tx(made.how)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {made.reserved === undefined ? <Button icon={CalendarDays}>{w.useIn}</Button> : null}
        <Button variant="secondary" icon={BookOpen}>
          {w.openRecipe}
        </Button>
        <Button variant="secondary">{w.edit}</Button>
      </div>
    </div>
  )
}

const CookedRow = ({
  food,
  selected,
  onOpen
}: {
  readonly food: PantryFood
  readonly selected: boolean
  readonly onOpen: () => void
}) => {
  const { w, tx, longDay } = useWords()
  if (food.made === undefined) return null
  return (
    <li>
      <button
        type="button"
        aria-pressed={selected}
        onClick={onOpen}
        className={cx(
          "-mx-3 flex w-[calc(100%+1.5rem)] cursor-pointer items-start gap-3.5 rounded-control px-3 py-3 text-left",
          selected && "bg-accent-soft"
        )}
      >
        <DishMark dish={food.made.dish} size="lg" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-headline text-text">{tx(food.name)}</span>
          <span className="text-callout text-text">
            {tx(food.amount)}, {w.goodUntil(longDay(food.made.keepsUntil))}
          </span>
          <span className={cx("text-callout first-letter:uppercase block", selected ? "text-text" : "text-text-muted")}>
            {food.made.reserved === undefined ? w.free : tx(food.made.reserved)}
          </span>
        </span>
      </button>
    </li>
  )
}

const PlaceList = ({
  place,
  open,
  onOpen
}: {
  readonly place: Where
  readonly open: string | undefined
  readonly onOpen: (id: string) => void
}) => {
  const { w, tx } = useWords()
  const cooked = pantry[place].filter((food) => food.made !== undefined)
  const rest = pantry[place].filter((food) => food.made === undefined)
  return (
    <section className="min-w-0">
      <h2 className="flex items-center gap-2.5 border-b border-border pb-2 text-title text-text">
        <Icon icon={signs[place]} size={22} className="text-accent" />
        {w[place]}
      </h2>
      <ul className="py-1 empty:hidden">
        {cooked.map((food) => (
          <CookedRow
            key={food.id}
            food={food}
            selected={food.id === open}
            onOpen={() => {
              onOpen(food.id)
            }}
          />
        ))}
      </ul>
      <ul className={cx(cooked.length > 0 && "border-t border-border")}>
        {rest.map((food) => (
          <li key={food.id} className="flex min-h-11 items-center justify-between gap-4 text-body text-text">
            {tx(food.name)}
            <span className="text-text-muted">{tx(food.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

export const Pantry = ({ go, detail }: { readonly go: Go; readonly detail: boolean }) => {
  const { w, tx } = useWords()
  const shape = useShape()
  const wide = shape === "wide"
  const [open, setOpen] = useState<string | undefined>(wide || detail ? "p-sauce" : undefined)
  const place = places.find((candidate) => pantry[candidate].some(({ id }) => id === open)) ?? "fridge"
  const food = pantry[place].find((candidate) => candidate.id === open)
  const lists = places.map((place) => (
    <PlaceList key={place} place={place} open={wide ? open : undefined} onOpen={setOpen} />
  ))
  if (wide) {
    return (
      <Frame active="pantry" go={go}>
        <DesktopScreen body="flow" toolbar={<Toolbar title={w.pantry} />}>
          <div className="grid flex-1 grid-cols-[minmax(0,1fr)_20rem] xl:grid-cols-[minmax(0,1fr)_26rem]">
            <div className="grid grid-cols-2 content-start gap-x-10 gap-y-8 px-6 py-5 xl:grid-cols-3">{lists}</div>
            {food?.made === undefined ? null : (
              <aside className="flex flex-col gap-5 bg-surface-muted px-6 py-6 xl:px-8">
                <div className="flex items-center gap-4">
                  <DishMark dish={food.made.dish} size="lg" />
                  <h2 className="text-section text-text">{tx(food.name)}</h2>
                </div>
                <Detail food={food} place={place} />
              </aside>
            )}
          </div>
        </DesktopScreen>
      </Frame>
    )
  }
  return (
    <Frame active="pantry" go={go}>
      <div className={cx("flex flex-col gap-7 pt-5", shape === "upright" ? "px-8" : "px-5")}>
        <h1 className="text-display text-text">{w.pantry}</h1>
        <div className={cx("grid gap-y-8", shape === "upright" && "grid-cols-2 gap-x-10")}>{lists}</div>
      </div>
      <Sheet
        open={food?.made !== undefined}
        title={food === undefined ? "" : tx(food.name)}
        closeLabel={w.close}
        onClose={() => {
          setOpen(undefined)
        }}
      >
        {food === undefined ? null : <Detail food={food} place={place} />}
      </Sheet>
    </Frame>
  )
}
