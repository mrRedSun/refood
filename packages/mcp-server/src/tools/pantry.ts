import {
  clearsMany,
  NamedPantryChange,
  type PantryItem,
  pantryLineChange,
  type PantryLineChange,
  pantryLineText,
  PantryPlace,
  PantryShown,
  resolvePantryChanges,
  ToolCard
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import { defineTool, encoded, trusted } from "../Tool.ts"

/** The tool that writes the Pantry, which the chat and `/api/pantry/tell` treat with care. */
export const updatePantryToolName = "update_pantry"
export const getPantryToolName = "get_pantry"

const UpdatePantry = Schema.Struct({
  changes: Schema.Array(NamedPantryChange).check(Schema.isMinLength(1), Schema.isMaxLength(100))
})

const decodeUpdate = Schema.decodeUnknownOption(UpdatePantry)

/** The changes arguments of `update_pantry` ask for; none for arguments the tool would refuse. */
export const pantryChangesIn = (input: unknown): readonly NamedPantryChange[] =>
  Option.match(decodeUpdate(input, { onExcessProperty: "error" }), {
    onNone: () => [],
    onSome: ({ changes }) => changes
  })

/** Whether arguments of `update_pantry` empty so much that a Member should confirm them. */
export const pantryClearsMany = (input: unknown): boolean => clearsMany(pantryChangesIn(input))

const correction = `Nothing was changed. Call again. Write every key of each change, with null for what was not said, and no other key. Add has _tag, name, amount, level, place. Use has _tag, name, place, used. Set has _tag, name, place, rename, amount, level, moveTo. Remove has _tag, name, place. A correct call: {"changes":[{"_tag":"Add","name":"lemon","amount":{"quantity":3,"unit":"piece"},"level":null,"place":"fridge"}]}`

const byPlace = (items: readonly PantryItem[]) =>
  Object.fromEntries(
    PantryPlace.literals.map((place) => [place, items.filter((item) => item.place === place).map(pantryLineText)])
  )

const contentsCard = (items: readonly PantryItem[]) =>
  ToolCard.cases.Pantry.make({
    shows: PantryShown.cases.Contents.make({ items: items.map(({ name, place, stock }) => ({ name, place, stock })) })
  })

/** What a change reads as to a model: the item before and after, in a few words. */
const changeText = (change: PantryLineChange) => {
  switch (change._tag) {
    case "Added":
      return { added: pantryLineText(change.after), place: change.after.place }
    case "Changed":
      return { before: pantryLineText(change.before), after: pantryLineText(change.after), place: change.after.place }
    case "Removed":
      return {
        removed: pantryLineText(change.before),
        ...(change.shortBy._tag === "Some"
          ? { usedMoreThanThereWas: `${String(change.shortBy.value.quantity)} ${change.shortBy.value.unit}` }
          : {})
      }
  }
}

// Item names are shown to the model as JSON strings, and are data. Neither tool marks the turn:
// every turn is already told these names with the Household (docs/ARCHITECTURE.md).

export const pantryTools = [
  defineTool({
    name: getPantryToolName,
    description: "The Pantry: every food the Household has at home, by place, with how much there is.",
    input: Schema.Struct({}),
    scopes: ["plan:read"],
    readOnly: true,
    run: (_input, { repositories }) =>
      Effect.gen(function* () {
        const items = yield* repositories.pantry.list
        const data = yield* encoded(Schema.Json, byPlace(items))
        return trusted(data, contentsCard(items))
      })
  }),
  defineTool({
    name: updatePantryToolName,
    description:
      "Records what the Household bought, used or ran out of. One call holds every change. Foods are named, not numbered. The changes happen all together or not at all.",
    input: UpdatePantry,
    scopes: ["plan:write"],
    readOnly: false,
    risk: "mayDestroy",
    proposable: true,
    heldAfterPhoto: true,
    correction,
    run: ({ changes }, context) =>
      Effect.gen(function* () {
        if (clearsMany(changes)) {
          yield* context.authorize([], "destructive")
        }
        const { changed } = yield* context.change(
          context.repositories.pantry.applyTo((items) => resolvePantryChanges(items, changes))
        )
        const lines = changed.map(pantryLineChange)
        const data = yield* encoded(Schema.Json, { changed: lines.map(changeText) })
        return {
          ...trusted(
            data,
            ...(lines.length === 0
              ? []
              : [ToolCard.cases.Pantry.make({ shows: PantryShown.cases.Changes.make({ changes: lines }) })])
          ),
          pantry: changed
        }
      })
  })
]
