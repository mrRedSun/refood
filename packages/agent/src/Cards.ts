import { CartDiff, ImportJobId, KitchenNoteId, RecipeId, type ToolCard } from "@refood/domain"
import type { ToolResult } from "@refood/mcp-server"
import { Option, Schema } from "effect"

// The cards a successful tool call shows in the chat, read from the result `mcp-server` gives.

const SavedRecipe = Schema.Struct({ id: RecipeId, content: Schema.Struct({ title: Schema.String }) })
const SavedNote = Schema.Struct({ id: KitchenNoteId, text: Schema.String })
const SyncedCart = Schema.Struct({ changed: CartDiff })
const StartedImport = Schema.Struct({ jobId: ImportJobId })
const Quoted = Schema.Struct({ data: Schema.Json })

const read = <S extends Schema.ConstraintDecoder<unknown>>(
  schema: S,
  data: unknown,
  card: (value: S["Type"]) => readonly ToolCard[]
): readonly ToolCard[] => Option.match(Schema.decodeUnknownOption(schema)(data), { onNone: () => [], onSome: card })

/** A result that can hold outside content wraps its data in a notice. */
const dataOf = (result: ToolResult): unknown =>
  result.untrusted
    ? Option.getOrUndefined(Option.map(Schema.decodeUnknownOption(Quoted)(result.content), ({ data }) => data))
    : result.content

export const cardsOf = (tool: string, result: ToolResult): readonly ToolCard[] => {
  if (result.isError) {
    return []
  }
  const data = dataOf(result)
  switch (tool) {
    case "create_recipe":
    case "update_recipe":
    case "restore_recipe_revision":
      return read(SavedRecipe, data, ({ id, content }) => [{ _tag: "Recipe", recipeId: id, title: content.title }])
    case "update_kitchen_notes":
      return read(SavedNote, data, ({ id, text }) => [{ _tag: "KitchenNote", noteId: id, text }])
    case "silpo_sync_cart":
      return read(SyncedCart, data, ({ changed }) =>
        changed.length === 0 ? [] : [{ _tag: "CartChange", diff: changed }]
      )
    case "import_recipe_from_url":
    case "import_recipe_from_text":
      return read(StartedImport, data, ({ jobId }) => [{ _tag: "ImportJob", jobId }])
    default:
      return []
  }
}
