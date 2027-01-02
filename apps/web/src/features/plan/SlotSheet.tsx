import {
  Eaters,
  everyone,
  keptBy,
  Meal,
  MealStateInput,
  type MemberId,
  sameEaters,
  Servings,
  SlotWrite,
  type MealSlot,
  type SharedDishes
} from "@refood/domain"
import { Button, Check, cx, Icon, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import type { RecipeSummary, Week } from "../../api/planApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import type { PlannedDish } from "./model/dishes.ts"
import { SelectField, ServingsStepper } from "./Fields.tsx"
import { dayName, days, shortDayName } from "./format.ts"
import { moveTo, rewrite } from "./placing.ts"
import { RecipePicker } from "./RecipePicker.tsx"
import { StateMark } from "./StateMark.tsx"
import { MemberAvatar } from "../../profile/picture/Pictures.tsx"
import { usePeople } from "./people.tsx"

/** The one small change that is open: a dish for a meal, or one thing about a planned dish. */
export type Target =
  /** `choose` also asks which day and meal, where no particular one was tapped. */
  | { readonly _tag: "Add"; readonly day: number; readonly meal: Meal; readonly choose: boolean }
  | { readonly _tag: "Swap"; readonly slot: MealSlot }
  | { readonly _tag: "Servings"; readonly slot: MealSlot }
  | { readonly _tag: "Move"; readonly slot: MealSlot }
  | { readonly _tag: "Eaters"; readonly slot: MealSlot }
  | { readonly _tag: "State"; readonly slot: MealSlot }

export interface SlotSheetProps {
  readonly week: Week
  readonly target: Target | undefined
  readonly recipes: readonly RecipeSummary[]
  readonly dishes: readonly PlannedDish[]
  readonly saving: boolean
  readonly onSave: (write: SlotWrite) => void
  /** Records a state set by hand. */
  readonly onState: (slot: MealSlot, state: MealStateInput) => void
  readonly onClose: () => void
}

type FormProps = Omit<SlotSheetProps, "target">

const AddForm = ({
  week,
  target,
  recipes,
  saving,
  onSave
}: FormProps & { readonly target: Extract<Target, { _tag: "Add" }> }) => {
  const { t, locale } = useI18n()
  const people = usePeople()
  const [day, setDay] = useState(String(target.day))
  const [meal, setMeal] = useState<Meal>(target.meal)
  return (
    <div className="flex flex-col gap-4">
      {target.choose ? (
        <div className="flex gap-3">
          <SelectField
            label={t.plan.day}
            value={day}
            options={days.map((value) => ({ value: String(value), label: dayName(locale, week, value) }))}
            onChange={setDay}
          />
          <SelectField
            label={t.plan.meal}
            value={meal}
            options={Meal.literals.map((value) => ({ value, label: t.plan.meals[value] }))}
            onChange={setMeal}
          />
        </div>
      ) : null}
      <RecipePicker
        recipes={recipes}
        selected={undefined}
        onSelect={(recipe) => {
          if (saving) return
          onSave(
            SlotWrite.cases.Add.make({
              day: Number(day),
              meal,
              recipeId: Option.some(recipe.id),
              // A dish for everyone is cooked for everyone, until somebody sets it by hand.
              servings: people.length > 0 ? Servings.make(people.length) : recipe.content.servings
            })
          )
        }}
      />
    </div>
  )
}

/** The servings most meals are for, one tap each. */
const usual = Array.from({ length: 12 }, (_, index) => index + 1)

const ServingsForm = ({ slot, saving, onSave, onClose }: FormProps & { readonly slot: MealSlot }) => {
  const { t } = useI18n()
  const [servings, setServings] = useState<number>(slot.servings)
  const save = (count: number) => {
    if (count === slot.servings) onClose()
    else onSave(rewrite(slot, { servings: Servings.make(count) }))
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-4 gap-2">
        {usual.map((count) => (
          <button
            key={count}
            type="button"
            aria-label={t.plan.servingsCount(count)}
            aria-pressed={count === slot.servings}
            disabled={saving}
            onClick={() => {
              save(count)
            }}
            className={cx(
              "min-h-12 cursor-pointer rounded-tall text-headline tabular-nums transition-transform active:scale-[0.96]",
              count === slot.servings
                ? "bg-primary text-on-primary"
                : "border border-border bg-surface text-text shadow-raised hover:bg-surface-muted"
            )}
          >
            {count}
          </button>
        ))}
      </div>
      <ServingsStepper value={servings} onChange={setServings} />
      <Button
        size="lg"
        fullWidth
        disabled={saving || servings === slot.servings}
        onClick={() => {
          save(servings)
        }}
      >
        {t.plan.save}
      </Button>
    </div>
  )
}

/**
 * Who a dish is for: everyone, or the Members ticked. Given to some Members in a meal that has a
 * dish for everyone, it asks once whether it is instead of that dish for them, or as well.
 */
const EatersForm = ({ slot, dishes, recipes, saving, onSave, onClose }: FormProps & { readonly slot: MealSlot }) => {
  const { t } = useI18n()
  const people = usePeople()
  const [chosen, setChosen] = useState<readonly MemberId[]>(
    slot.eatenBy._tag === "Everyone" ? [] : slot.eatenBy.memberIds
  )
  const [asking, setAsking] = useState(false)
  const eaters: Eaters = chosen.length === 0 ? everyone : Eaters.cases.Members.make({ memberIds: chosen })
  const shared = dishes.filter(
    ({ slot: other }) =>
      other.id !== slot.id && other.day === slot.day && other.meal === slot.meal && other.eatenBy._tag === "Everyone"
  )
  const sharedName = shared
    .map(({ slot: other }) =>
      Option.match(other.recipeId, {
        onNone: () => t.plan.noRecipe,
        onSome: (id) => recipes.find((recipe) => recipe.id === id)?.content.title ?? t.plan.unknownRecipe
      })
    )
    .join(", ")
  const names = people
    .filter((person) => chosen.includes(person.memberId))
    .map((person) => person.displayName)
    .join(", ")
  const give = (choice?: SharedDishes) => {
    onSave(rewrite(slot, { eatenBy: eaters, ...(choice === undefined ? {} : { shared: choice }) }))
  }
  const save = () => {
    if (sameEaters(eaters, slot.eatenBy)) onClose()
    else if (
      shared.length > 0 &&
      Option.isSome(
        keptBy(
          eaters,
          people.map((person) => person.memberId)
        )
      )
    )
      setAsking(true)
    else give()
  }
  if (asking) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-callout break-words text-text">{t.plan.sharedQuestion(names, sharedName)}</p>
        <Button
          size="lg"
          fullWidth
          disabled={saving}
          onClick={() => {
            give("instead")
          }}
        >
          {t.plan.instead(sharedName)}
        </Button>
        <Button
          size="lg"
          variant="secondary"
          fullWidth
          disabled={saving}
          onClick={() => {
            give("alongside")
          }}
        >
          {t.plan.alongside(sharedName)}
        </Button>
      </div>
    )
  }
  const row = (selected: boolean) =>
    cx(
      "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-tall px-3 text-left text-callout transition-colors",
      selected
        ? "bg-primary text-on-primary"
        : "border border-border bg-surface text-text shadow-raised hover:bg-surface-muted"
    )
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        aria-pressed={chosen.length === 0}
        disabled={saving}
        className={row(chosen.length === 0)}
        onClick={() => {
          setChosen([])
        }}
      >
        <span className="min-w-0 flex-1 break-words">{t.plan.everyone}</span>
        {chosen.length === 0 ? <Icon icon={Check} size={18} /> : null}
      </button>
      {people.map((person) => {
        const selected = chosen.includes(person.memberId)
        return (
          <button
            key={person.memberId}
            type="button"
            aria-pressed={selected}
            disabled={saving}
            className={row(selected)}
            onClick={() => {
              setChosen((current) =>
                current.includes(person.memberId)
                  ? current.filter((id) => id !== person.memberId)
                  : [...current, person.memberId]
              )
            }}
          >
            <span aria-hidden="true">
              <MemberAvatar id={person.memberId} name={person.displayName} size="sm" />
            </span>
            <span className="min-w-0 flex-1 break-words">{person.displayName}</span>
            {selected ? <Icon icon={Check} size={18} /> : null}
          </button>
        )
      })}
      <Button size="lg" fullWidth disabled={saving} onClick={save} className="mt-2">
        {t.plan.save}
      </Button>
    </div>
  )
}

/** How a state a Member sets by hand is written: they cannot write finishing steps, only keep them. */
const handStates = (slot: MealSlot): readonly MealStateInput[] => [
  MealStateInput.cases.Uncooked.make({}),
  ...(slot.state._tag === "Prepped" ? [MealStateInput.cases.Prepped.make({ steps: slot.state.steps })] : []),
  MealStateInput.cases.Cooked.make({ reheat: slot.state._tag === "Cooked" ? slot.state.reheat : Option.none() })
]

/** How far the meal is, corrected by hand: one tap, and nothing when it is already so. */
const StateForm = ({ slot, saving, onState, onClose }: FormProps & { readonly slot: MealSlot }) => {
  const { t } = useI18n()
  return (
    <div className="flex flex-col gap-2">
      {handStates(slot).map((state) => {
        const current = state._tag === slot.state._tag
        return (
          <button
            key={state._tag}
            type="button"
            aria-pressed={current}
            disabled={saving}
            onClick={() => {
              if (current) onClose()
              else onState(slot, state)
            }}
            className={cx(
              "flex min-h-14 w-full cursor-pointer items-center gap-3 rounded-tall px-3 py-2 text-left transition-colors",
              current
                ? "bg-accent-soft text-on-accent-soft"
                : "border border-border bg-surface text-text shadow-raised hover:bg-surface-muted"
            )}
          >
            <StateMark state={state._tag} size={20} />
            <span className="flex min-w-0 flex-1 flex-col break-words">
              <span className="text-callout font-semibold">{t.plan.states[state._tag]}</span>
              <span className="text-footnote">{t.plan.stateMeans[state._tag]}</span>
            </span>
            {current ? <Icon icon={Check} size={18} /> : null}
          </button>
        )
      })}
    </div>
  )
}

/** Every meal of the week, one tap each. A dot marks a meal that already holds something. */
const MoveForm = ({ week, slot, dishes, saving, onSave }: FormProps & { readonly slot: MealSlot }) => {
  const { t, locale } = useI18n()
  return (
    <table className="w-full table-fixed border-separate border-spacing-1">
      <colgroup>
        <col className="w-16" />
      </colgroup>
      <thead>
        <tr>
          <td />
          {Meal.literals.map((meal) => (
            <th key={meal} scope="col" className="text-caption font-medium break-words text-text-muted">
              {t.plan.meals[meal]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {days.map((day) => (
          <tr key={day}>
            <th scope="row" className="text-left text-footnote font-medium text-text first-letter:uppercase">
              {shortDayName(locale, week, day)}
            </th>
            {Meal.literals.map((meal) => {
              const here = slot.day === day && slot.meal === meal
              const taken = dishes.some((dish) => dish.slot.day === day && dish.slot.meal === meal)
              return (
                <td key={meal}>
                  <button
                    type="button"
                    aria-label={t.plan.moveTo(t.plan.meals[meal], dayName(locale, week, day))}
                    aria-current={here ? "true" : undefined}
                    disabled={here || saving}
                    onClick={() => {
                      Option.map(moveTo(slot, day, meal), onSave)
                    }}
                    className={cx(
                      "flex h-11 w-full cursor-pointer items-center justify-center rounded-control transition-transform active:scale-[0.95]",
                      here
                        ? "bg-primary text-on-primary"
                        : "border border-border bg-surface text-text-muted shadow-raised hover:bg-surface-muted"
                    )}
                  >
                    {here ? <Icon icon={Check} size={18} /> : null}
                    {!here && taken ? <span aria-hidden="true" className="size-2 rounded-full bg-accent" /> : null}
                  </button>
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const Form = ({ target, ...props }: FormProps & { readonly target: Target }) => {
  const { t } = useI18n()
  if (target._tag === "Add") return <AddForm {...props} target={target} />
  const { slot } = target
  const name = Option.match(slot.recipeId, {
    onNone: () => t.plan.noRecipe,
    onSome: (id) => props.recipes.find((recipe) => recipe.id === id)?.content.title ?? t.plan.unknownRecipe
  })
  const change = () => {
    switch (target._tag) {
      case "Swap":
        return (
          <RecipePicker
            recipes={props.recipes}
            selected={Option.getOrUndefined(slot.recipeId)}
            onSelect={(recipe) => {
              if (Option.contains(slot.recipeId, recipe.id)) props.onClose()
              else if (!props.saving) props.onSave(rewrite(slot, { recipeId: Option.some(recipe.id) }))
            }}
          />
        )
      case "Servings":
        return <ServingsForm {...props} slot={slot} />
      case "Move":
        return <MoveForm {...props} slot={slot} />
      case "Eaters":
        return <EatersForm {...props} slot={slot} />
      case "State":
        return <StateForm {...props} slot={slot} />
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-callout font-semibold break-words text-text">{name}</p>
      {change()}
    </div>
  )
}

/** Puts a dish on a meal, swaps it, moves it or changes its servings. */
export const SlotSheet = ({ target, ...props }: SlotSheetProps) => {
  const { t, locale } = useI18n()
  const title = () => {
    switch (target?._tag) {
      case undefined:
        return ""
      case "Add":
        return target.choose
          ? t.plan.addDish
          : t.plan.slotTitle(t.plan.meals[target.meal], dayName(locale, props.week, target.day))
      case "Swap":
        return t.plan.swap
      case "Servings":
        return t.plan.servings
      case "Move":
        return t.plan.move
      case "Eaters":
        return t.plan.forWhom
      case "State":
        return t.plan.whatsDone
    }
  }
  return (
    <Sheet open={target !== undefined} onClose={props.onClose} title={title()} closeLabel={t.close}>
      {target === undefined ? null : <Form {...props} target={target} />}
    </Sheet>
  )
}
