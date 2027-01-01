import { Amount, type Unit } from "@refood/domain"
import { Option, Schema } from "effect"

/** What a row asks about: an amount a Member may correct, or words that stand for one. */
export type ReviewAmount =
  | { readonly _tag: "Editable"; readonly unit: Unit; readonly initial: string }
  | { readonly _tag: "Fixed"; readonly text: string }

/** One thing offered, to be taken as it is, corrected or left out. */
export interface ReviewRow<Id extends string> {
  readonly id: Id
  readonly name: string
  readonly hint: Option.Option<string>
  readonly chosen: boolean
  readonly amount: ReviewAmount
}

export interface ReviewEdit {
  readonly chosen?: boolean
  readonly text?: string
}
export type ReviewEdits<Id extends string> = ReadonlyMap<Id, ReviewEdit>

export interface Reviewed<Id extends string> {
  readonly row: ReviewRow<Id>
  readonly chosen: boolean
  /** What the amount field holds; empty for a fixed amount. */
  readonly text: string
  /** The amount typed, when it is one. */
  readonly amount: Option.Option<Amount>
}

const decodeAmount = Schema.decodeUnknownOption(Amount)

export const reviewed = <Id extends string>(
  rows: readonly ReviewRow<Id>[],
  edits: ReviewEdits<Id>
): readonly Reviewed<Id>[] =>
  rows.map((row) => {
    const edit = edits.get(row.id)
    const text = row.amount._tag === "Editable" ? (edit?.text ?? row.amount.initial) : ""
    const amount =
      row.amount._tag === "Editable"
        ? // A comma or a point, as either keyboard writes it.
          decodeAmount({ quantity: Number(text.trim().replace(",", ".")), unit: row.amount.unit })
        : Option.none()
    return { row, chosen: edit?.chosen ?? row.chosen, text, amount }
  })

/** What a confirmation takes: the chosen rows, or none while there is nothing or a wrong amount. */
export const confirmable = <Id extends string>(
  entries: readonly Reviewed<Id>[]
): Option.Option<readonly Reviewed<Id>[]> => {
  const chosen = entries.filter((entry) => entry.chosen)
  return chosen.length > 0 && chosen.every((entry) => entry.row.amount._tag === "Fixed" || Option.isSome(entry.amount))
    ? Option.some(chosen)
    : Option.none()
}

export const edited = <Id extends string>(edits: ReviewEdits<Id>, id: Id, edit: ReviewEdit): ReviewEdits<Id> =>
  new Map(edits).set(id, { ...edits.get(id), ...edit })
