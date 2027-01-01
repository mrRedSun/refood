import {
  comparePantry,
  FoodName,
  type Locale,
  type PantryItem,
  type PantryItemId,
  pantryPhotoChanges,
  type PantryPhotoApplyRequest,
  type PantryPhotoProposal,
  type PantryPlace,
  pantryScaled,
  meaningOf,
  type PhotoComparedLine,
  type PhotoMeaning,
  type ReviewedFood,
  type SeenFood
} from "@refood/domain"
import { Option, Result, Schema } from "effect"
import { type FormUnit, typedAmount, typedQuantity } from "../../pantry/model/form.ts"

// What the Member has made of a photo's card before applying it: what is ticked and what was corrected.

export interface LineDraft {
  readonly name: string
  /** As typed; empty for a food without an amount. */
  readonly quantity: string
  readonly unit: FormUnit
  readonly place: PantryPlace
  /** The Member chose the place. */
  readonly moved: boolean
  /** The chef was sure of the food. */
  readonly sure: boolean
  readonly ticked: boolean
}

/** The groups a card lists its foods in, by how each stands to the Pantry. */
export type PhotoGroup = PhotoComparedLine["_tag"]

/** The line whose fields are open, and the group it was opened in. */
export interface Editing {
  readonly line: number
  readonly group: PhotoGroup
}

export interface PhotoDraft {
  readonly meaning: PhotoMeaning
  /** One for each food of the proposal, in its order. */
  readonly lines: readonly LineDraft[]
  /** The items not seen that the Member says are gone. */
  readonly gone: ReadonlySet<PantryItemId>
  readonly editing: Option.Option<Editing>
}

const lineOf = (locale: Locale, { amount, name, place, sure }: SeenFood): LineDraft => {
  const shown = Option.map(amount, pantryScaled)
  return {
    name,
    quantity: Option.match(shown, { onNone: () => "", onSome: ({ quantity }) => typedQuantity(locale, quantity) }),
    unit: Option.match(shown, { onNone: () => "piece", onSome: ({ unit }) => unit }),
    place,
    moved: false,
    sure,
    // A food the chef was not sure of is the Member's to tick.
    ticked: sure
  }
}

export const draftOfProposal = (locale: Locale, { foods, shows }: PantryPhotoProposal): PhotoDraft => ({
  meaning: meaningOf(shows),
  lines: foods.map((food) => lineOf(locale, food)),
  gone: new Set(),
  editing: Option.none()
})

export type PhotoEdit =
  | { readonly _tag: "Meant"; readonly meaning: PhotoMeaning }
  | { readonly _tag: "Ticked"; readonly line: number; readonly ticked: boolean }
  | { readonly _tag: "Gone"; readonly itemId: PantryItemId; readonly gone: boolean }
  | { readonly _tag: "Opened"; readonly editing: Option.Option<Editing> }
  | {
      readonly _tag: "Corrected"
      readonly line: number
      readonly correction: Partial<Pick<LineDraft, "name" | "quantity" | "unit" | "place">>
    }

const changedLine = (draft: PhotoDraft, at: number, change: (line: LineDraft) => LineDraft): PhotoDraft => ({
  ...draft,
  lines: draft.lines.map((line, index) => (index === at ? change(line) : line))
})

export const photoReducer = (draft: PhotoDraft, edit: PhotoEdit): PhotoDraft => {
  switch (edit._tag) {
    case "Meant":
      return { ...draft, meaning: edit.meaning }
    case "Ticked":
      return changedLine(draft, edit.line, (line) => ({ ...line, ticked: edit.ticked }))
    case "Gone": {
      const gone = new Set(draft.gone)
      if (edit.gone) gone.add(edit.itemId)
      else gone.delete(edit.itemId)
      return { ...draft, gone }
    }
    case "Opened":
      return { ...draft, editing: edit.editing }
    case "Corrected":
      // Whoever corrects a line means it.
      return changedLine(draft, edit.line, (line) => ({
        ...line,
        ...edit.correction,
        moved: line.moved || edit.correction.place !== undefined,
        ticked: true
      }))
  }
}

export type LineProblem = "name" | "amount"

const decodeName = Schema.decodeUnknownOption(FoodName)

const reviewed = ({ moved, name, place, quantity, unit }: LineDraft): Result.Result<ReviewedFood, LineProblem> => {
  const food = decodeName(name)
  if (Option.isNone(food)) return Result.fail("name")
  if (quantity.trim() === "") return Result.succeed({ name: food.value, amount: Option.none(), place, moved })
  const amount = typedAmount(quantity, unit)
  return Option.isNone(amount) ? Result.fail("amount") : Result.succeed({ name: food.value, amount, place, moved })
}

export interface PhotoRow {
  /** The food's place in the proposal, which names the line to the reducer. */
  readonly index: number
  readonly draft: LineDraft
  readonly compared: PhotoComparedLine
  readonly problem: Option.Option<LineProblem>
}

export interface PhotoView {
  readonly changed: readonly PhotoRow[]
  readonly fresh: readonly PhotoRow[]
  readonly same: readonly PhotoRow[]
  readonly notSeen: readonly PantryItem[]
  /** How many changes a tap would write. */
  readonly count: number
  /** What a tap sends; none while nothing would change or a line cannot be read. */
  readonly request: Option.Option<PantryPhotoApplyRequest>
}

/** The card over the Pantry as it is. A line that cannot be read is compared as the photo had it. */
export const photoView = (
  draft: PhotoDraft,
  proposal: PantryPhotoProposal,
  items: readonly PantryItem[]
): PhotoView => {
  const read = draft.lines.map(reviewed)
  const foods = proposal.foods.map((seen, index): ReviewedFood => {
    const line = read[index]
    return line === undefined || Result.isFailure(line) ? { ...seen, moved: false } : line.success
  })
  const comparison = comparePantry(items, foods, draft.meaning, proposal.places)
  const rows = comparison.lines.flatMap((compared, index): readonly PhotoRow[] => {
    const line = draft.lines[index]
    const result = read[index]
    if (line === undefined || result === undefined) return []
    return [{ index, draft: line, compared, problem: Result.getFailure(result) }]
  })
  const gone = new Set(comparison.notSeen.flatMap(({ id }) => (draft.gone.has(id) ? [id] : [])))
  const ticked = new Set(rows.flatMap((row) => (row.draft.ticked ? [row.index] : [])))
  const changes = pantryPhotoChanges(comparison, foods, { ticked, gone })
  const sendable = changes.length > 0 && rows.every((row) => !row.draft.ticked || Option.isNone(row.problem))
  // A line stays where it was opened while it is typed in, so its fields do not jump away.
  const groupOf = ({ compared, index }: PhotoRow): PhotoGroup =>
    Option.match(
      Option.filter(draft.editing, ({ line }) => line === index),
      { onNone: () => compared._tag, onSome: ({ group }) => group }
    )
  const of = (group: PhotoGroup) => rows.filter((row) => groupOf(row) === group)
  return {
    changed: of("Changed"),
    fresh: of("New"),
    same: of("Same"),
    notSeen: comparison.notSeen,
    count: changes.length,
    request: sendable
      ? Option.some({
          meaning: draft.meaning,
          foods: foods.map((food, index) => ({ ...food, ticked: ticked.has(index) })),
          gone: [...gone],
          expected: changes
        })
      : Option.none()
  }
}
