import { maxPantryItems, type PantryItem, PantryPlace, StapleLevel } from "@refood/domain"
import { Button, SegmentedControl, TextArea, TextField } from "@refood/ui"
import { Option } from "effect"
import { useRef, useState } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { SelectField } from "../plan/Fields.tsx"
import {
  changeFrom,
  type Draft,
  draftOf,
  emptyDraft,
  formUnits,
  type HomeDraft,
  placeOf,
  rebaseDraft
} from "./model/form.ts"
import { itemText } from "./model/words.ts"
import type { Submitted } from "./PantryStore.tsx"
import type { PantryView } from "./usePantryView.ts"

type Status = { readonly _tag: "Editing" } | { readonly _tag: "Saving" } | Exclude<Submitted, { readonly _tag: "Done" }>

const editing: Status = { _tag: "Editing" }

/** Adds an item, or changes or removes the one given. */
export const ItemForm = ({ item, view }: { readonly item: PantryItem | undefined; readonly view: PantryView }) => {
  const { t, locale } = useI18n()
  const words = t.pantry
  /** The item the form was filled from; a conflict moves it to what somebody else wrote. */
  const [base, setBase] = useState(item)
  const [draft, setDraft] = useState<Draft>(() => (item === undefined ? emptyDraft(view.place) : draftOf(item, locale)))
  const [status, setStatus] = useState<Status>(editing)
  const [invalid, setInvalid] = useState<"name" | "amount" | "home" | undefined>(undefined)
  const form = useRef<HTMLFormElement>(null)
  const saving = status._tag === "Saving"
  const full = item === undefined && view.total >= maxPantryItems
  const blocked = saving || !view.online

  const set = (next: Partial<Draft>) => {
    setDraft((current) => ({ ...current, ...next }))
    setInvalid(undefined)
  }

  const setHome = (next: Partial<HomeDraft>) => {
    setDraft((current) => ({ ...current, home: Option.map(current.home, (home) => ({ ...home, ...next })) }))
    setInvalid(undefined)
  }

  const nameField = () => form.current?.querySelector<HTMLInputElement>("input")

  const finish = (outcome: Submitted, another: boolean) => {
    if (outcome._tag === "Done") {
      setStatus(editing)
      if (!another) {
        view.close()
        return
      }
      setDraft({ ...emptyDraft(view.place), place: draft.place, placeChosen: draft.placeChosen, kind: draft.kind })
      nameField()?.focus()
      return
    }
    setStatus(outcome)
    if (outcome._tag === "Conflict" && base !== undefined) {
      setDraft((current) => rebaseDraft(current, base, outcome.now, locale))
      setBase(outcome.now)
    }
  }

  const save = (another: boolean) => {
    if (blocked || full) return
    const filled = changeFrom(draft, base, view.all)
    switch (filled._tag) {
      case "Invalid":
        setInvalid(filled.field)
        return
      case "Unchanged":
        view.close()
        return
      case "Change":
        setStatus({ _tag: "Saving" })
        void view.store.submit(filled.change).then((outcome) => {
          finish(outcome, another)
        })
    }
  }

  const remove = () => {
    if (base === undefined) return
    setStatus({ _tag: "Saving" })
    void view.store.submit({ _tag: "Remove", itemId: base.id, version: base.version }).then((outcome) => {
      finish(outcome, false)
    })
  }

  const problem = (): string | undefined => {
    if (full) return words.full
    switch (status._tag) {
      case "Editing":
      case "Saving":
        return view.online ? undefined : words.offline
      case "Conflict":
        return words.conflict(status.now.name, itemText({ locale, t }, status.now))
      case "Gone":
        return words.gone(base?.name ?? draft.name)
      case "Refused":
        return status.reason === "full" ? words.full : words.refused[status.reason]
    }
  }
  const message = problem()

  return (
    <form
      ref={form}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        save(false)
      }}
    >
      <TextField
        label={words.name}
        value={draft.name}
        maxLength={200}
        autoComplete="off"
        {...(invalid === "name" ? { error: words.nameNeeded } : {})}
        onValueChange={(name) => {
          set({ name })
        }}
      />
      <div className="flex flex-col gap-1.5">
        <span className="text-footnote font-medium text-text-muted">{words.kind}</span>
        <SegmentedControl
          label={words.kind}
          value={draft.kind}
          options={[
            { value: "amount", label: words.measured },
            { value: "staple", label: words.staple }
          ]}
          onChange={(kind) => {
            set({ kind })
          }}
        />
      </div>
      {draft.kind === "amount" ? (
        <div className="flex items-start gap-3">
          <TextField
            className="min-w-0 flex-1"
            label={words.amount}
            inputMode="decimal"
            autoComplete="off"
            value={draft.quantity}
            {...(invalid === "amount" ? { error: words.amountInvalid } : {})}
            onValueChange={(quantity) => {
              set({ quantity })
            }}
          />
          <SelectField
            label={t.shopping.unit}
            value={draft.unit}
            options={formUnits.map((value) => ({ value, label: t.shopping.units[value] }))}
            onChange={(unit) => {
              set({ unit })
            }}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-footnote font-medium text-text-muted">{words.level}</span>
          <SegmentedControl
            label={words.level}
            value={draft.level}
            options={StapleLevel.literals.map((value) => ({ value, label: words.levels[value] }))}
            onChange={(level) => {
              set({ level })
            }}
          />
        </div>
      )}
      <div className="flex">
        <SelectField
          label={words.place}
          value={placeOf(draft, view.all)}
          options={PantryPlace.literals.map((value) => ({ value, label: words.places[value] }))}
          onChange={(place) => {
            set({ place, placeChosen: true })
          }}
        />
      </div>
      {Option.match(draft.home, {
        onNone: () => null,
        onSome: (home) => (
          <>
            <TextArea
              label={words.home.description}
              value={home.description}
              maxLength={1000}
              onValueChange={(description) => {
                setHome({ description })
              }}
            />
            <TextArea
              label={words.home.howToUse}
              value={home.howToUse}
              maxLength={1000}
              onValueChange={(howToUse) => {
                setHome({ howToUse })
              }}
            />
            <div className="flex flex-wrap gap-3">
              <TextField
                className="min-w-36 flex-1"
                type="date"
                label={words.home.made}
                value={home.madeOn}
                onValueChange={(madeOn) => {
                  setHome({ madeOn })
                }}
              />
              <TextField
                className="min-w-36 flex-1"
                type="date"
                label={words.home.keeps}
                value={home.bestBefore}
                onValueChange={(bestBefore) => {
                  setHome({ bestBefore })
                }}
              />
            </div>
          </>
        )
      })}
      {invalid === "home" ? (
        <p role="alert" className="text-footnote text-danger">
          {words.home.notEmptied}
        </p>
      ) : null}
      {message === undefined ? null : (
        <p role="alert" className="text-footnote text-text">
          {message}
        </p>
      )}
      <div className="mt-1 flex flex-col gap-2 dense:flex-row dense:flex-wrap dense:items-center">
        <Button type="submit" size="lg" fullWidth disabled={blocked || full || status._tag === "Gone"}>
          {saving ? words.saving : status._tag === "Conflict" ? words.saveAgain : words.save}
        </Button>
        {item === undefined ? (
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            disabled={blocked || full}
            onClick={() => {
              save(true)
            }}
          >
            {words.saveAndAdd}
          </Button>
        ) : (
          // A line of its own, pulled left by its padding so that the words keep the left edge.
          <div className="dense:basis-full">
            <Button
              variant="danger"
              fullWidth
              className="dense:-ml-3.5"
              disabled={blocked || status._tag === "Gone"}
              onClick={remove}
            >
              {words.remove}
            </Button>
          </div>
        )}
      </div>
    </form>
  )
}
