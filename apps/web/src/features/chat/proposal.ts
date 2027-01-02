import {
  AggregateVersion,
  ChatCardId,
  ingredientKey,
  ChatPhotoId,
  KitchenNoteId,
  Meal,
  MealSlot,
  MealSlotId,
  MealStateInput,
  NamedReservation,
  MemberId,
  SharedDishes,
  MondayDate,
  proposedLines,
  NamedPantryChange,
  RecipeId,
  Servings,
  ShoppingListId,
  ShoppingNeed,
  SilpoProductId,
  type ItemMatch,
  type Locale,
  type ProposedAction,
  type CartPreview,
  type ProductOffer,
  type ProposedCart,
  type ProposedLine,
  type ProposedProduct,
  type ShoppingList,
  type WeekView
} from "@refood/domain"
import { Effect, Option, Schema } from "effect"
import type { CartError, RecipeSummary, Week } from "../../api/planApi.ts"
import { withApi, type WebApi } from "../../api/WebApi.ts"
import type { Dictionary } from "../../i18n/dictionary.ts"
import { formatNumber } from "../../i18n/plural.ts"
import { dayName, weekRange } from "../plan/format.ts"
import { formatAmount } from "../recipes/model/amounts.ts"
import { recipeCalls, type RecipeApi, type RecipeFailure } from "../recipes/api/RecipeApi.ts"

// What a proposed change would do, in the Member's words. A proposal comes from a turn that read
// outside text, so the button is the safeguard: it names its target, or it is not offered. A tool
// that is not listed here (such as `revert_checkpoint`) cannot be described.

const slotFields = { weekStart: MondayDate, day: MealSlot.fields.day, meal: Meal }

const call = <const Tool extends string, Fields extends Schema.Struct.Fields>(tool: Tool, input: Fields) =>
  Schema.Struct({ tool: Schema.Literal(tool), input: Schema.Struct(input) })

const ProposedChange = Schema.Union([
  call("save_suggestion", { cardId: ChatCardId }),
  call("delete_recipe", { id: RecipeId, version: AggregateVersion }),
  call("set_meal_slot", {
    ...slotFields,
    recipeId: Schema.NullOr(RecipeId),
    servings: Servings,
    forMemberIds: Schema.optionalKey(Schema.Array(MemberId)),
    shared: Schema.optionalKey(SharedDishes)
  }),
  call("remove_meal_slot", slotFields),
  call("mark_meal_slot", {
    weekStart: MondayDate,
    slotId: MealSlotId,
    state: Schema.NullOr(MealStateInput),
    eaten: Schema.NullOr(Schema.Boolean),
    reserve: Schema.NullOr(Schema.Array(NamedReservation))
  }),
  call("generate_shopping_list", { weekStart: MondayDate }),
  call("update_shopping_list_items", {
    listId: ShoppingListId,
    version: AggregateVersion,
    items: Schema.Array(ShoppingNeed)
  }),
  call("silpo_sync_cart", {
    items: Schema.NonEmptyArray(
      Schema.Struct({
        productId: SilpoProductId,
        quantity: Schema.Finite,
        companyId: Schema.optionalKey(Schema.NonEmptyString),
        branchId: Schema.optionalKey(Schema.NonEmptyString)
      })
    ),
    // A call that only fills is proposed too, in the turn after a photo.
    mode: Schema.optionalKey(Schema.Literals(["fill", "set"]))
  }),
  call("update_kitchen_notes", {
    change: Schema.TaggedUnion({
      Add: { text: Schema.NonEmptyString },
      Edit: { id: KitchenNoteId, version: AggregateVersion, text: Schema.NonEmptyString },
      Remove: { id: KitchenNoteId, version: AggregateVersion }
    })
  }),
  call("import_recipe_from_url", { url: Schema.NonEmptyString }),
  call("import_recipe_from_photo", { photoId: ChatPhotoId }),
  call("update_pantry", { changes: Schema.NonEmptyArray(NamedPantryChange) })
])
export type ProposedChange = typeof ProposedChange.Type

const decodeChange = Schema.decodeUnknownOption(ProposedChange)

export const parseProposal = (action: ProposedAction): Option.Option<ProposedChange> =>
  decodeChange(action, { onExcessProperty: "error" })

/** What the app has to read before it can name a change's target. */
export interface Known {
  readonly recipes: readonly RecipeSummary[]
  readonly week: Option.Option<WeekView>
  readonly list: Option.Option<ShoppingList>
  readonly matches: readonly ItemMatch[]
}

export const nothingKnown: Known = { recipes: [], week: Option.none(), list: Option.none(), matches: [] }

const slotKnown = (weekStart: Week) =>
  Effect.map(Effect.all([recipeCalls.list(""), withApi((api) => api.week(weekStart))]), ([recipes, week]): Known => ({
    ...nothingKnown,
    recipes,
    week: Option.some(week)
  }))

/** Whether every product of a cart change is already named here, so nothing has to be read. */
export const namedInChat = (change: ProposedChange, shown: Shown, preview: Option.Option<CartPreview>): boolean => {
  if (change.tool !== "silpo_sync_cart") return false
  const kept = new Set(Option.match(preview, { onNone: () => [], onSome: ({ products }) => products }).map(idOf))
  return change.input.items.every(({ productId }) => kept.has(productId) || shown.products.has(productId))
}

const idOf = ({ productId }: { readonly productId: SilpoProductId }): SilpoProductId => productId

export const knownFor = (
  change: ProposedChange
): Effect.Effect<Known, CartError | RecipeFailure, WebApi | RecipeApi> => {
  switch (change.tool) {
    case "delete_recipe":
      return Effect.map(recipeCalls.list(""), (recipes): Known => ({ ...nothingKnown, recipes }))
    case "set_meal_slot":
    case "remove_meal_slot":
    case "mark_meal_slot":
      return slotKnown(change.input.weekStart)
    case "update_shopping_list_items":
      return withApi((api) => Effect.map(api.currentList, (list): Known => ({ ...nothingKnown, list })))
    case "silpo_sync_cart":
      // Silpo names a product only in answer to the list's lines.
      return withApi((api) =>
        Effect.gen(function* () {
          const list = yield* api.currentList
          const matches = Option.isSome(list) ? yield* api.matchList(list.value.id) : []
          return { ...nothingKnown, list, matches } satisfies Known
        })
      )
    case "save_suggestion":
    case "generate_shopping_list":
    case "update_kitchen_notes":
    case "import_recipe_from_url":
    case "import_recipe_from_photo":
    case "update_pantry":
      return Effect.succeed(nothingKnown)
  }
}

export interface Description {
  /** The button's words: the change and its target. */
  readonly label: string
  /** More about its effect. */
  readonly lines: readonly string[]
  /** The products of a cart change, each by name. */
  readonly cart?: readonly ProposedLine[]
}

interface Words {
  readonly t: Dictionary
  readonly locale: Locale
}

const described = (label: string, ...lines: readonly string[]): Description => ({ label, lines })

const titleOf = (known: Known, id: RecipeId): Option.Option<string> =>
  Option.fromUndefinedOr(known.recipes.find((recipe) => recipe.id === id)?.content.title)

type SlotAt = Pick<MealSlot, "day" | "meal"> & { readonly weekStart: Week }

const slotName = ({ weekStart, day, meal }: SlotAt, { t, locale }: Words): string =>
  t.plan.slotTitle(t.plan.meals[meal], dayName(locale, weekStart, day))

const occupants = (week: WeekView, { day, meal }: SlotAt) =>
  week.slots.map(({ slot }) => slot).filter((slot) => slot.day === day && slot.meal === meal)

const namesOf = (slots: readonly MealSlot[], known: Known, { t }: Words): string =>
  slots
    .flatMap((slot) => Option.toArray(slot.recipeId))
    .map((id) => Option.getOrElse(titleOf(known, id), () => t.plan.unknownRecipe))
    .join(", ")

const amountText = (amount: ShoppingNeed["amount"], { t, locale }: Words): string =>
  Option.match(amount, {
    onNone: () => t.shopping.noUnit,
    onSome: ({ quantity, unit }) => `${formatNumber(locale, quantity)} ${t.shopping.units[unit]}`
  })

/** Each ingredient's name with all of its amounts, since one name can hold a line per unit. */
const byName = (items: readonly Pick<ShoppingNeed, "name" | "amount">[], words: Words) => {
  const grouped = new Map<string, { readonly name: string; readonly amounts: readonly string[] }>()
  for (const item of items) {
    const key = ingredientKey(item.name)
    const amounts = [...(grouped.get(key)?.amounts ?? []), amountText(item.amount, words)].sort()
    grouped.set(key, { name: item.name, amounts })
  }
  return grouped
}

const describeList = (
  current: ShoppingList,
  items: readonly ShoppingNeed[],
  words: Words
): Option.Option<Description> => {
  const proposal = words.t.chat.proposal
  const before = byName(current.items, words)
  const after = byName(items, words)
  const removed = [...before].filter(([key]) => !after.has(key)).map(([, line]) => line.name)
  const added = [...after].filter(([key]) => !before.has(key)).map(([, line]) => line.name)
  const changed = [...after].flatMap(([key, line]) => {
    const old = before.get(key)?.amounts.join(", ")
    const now = line.amounts.join(", ")
    return old === undefined || old === now ? [] : [{ name: line.name, text: `${line.name}: ${old} → ${now}` }]
  })
  if (removed.length + added.length + changed.length === 0) return Option.none()
  const label =
    removed.length > 0
      ? proposal.listRemove(removed.join(", "))
      : proposal.listChange([...added, ...changed.map((line) => line.name)].join(", "))
  return Option.some(
    described(
      label,
      ...removed.map(proposal.removed),
      ...added.map(proposal.added),
      ...changed.map((line) => line.text)
    )
  )
}

/** What is known of each product: what the proposal kept, else what the conversation has shown of it. */
const knownProducts = (
  matches: readonly ItemMatch[],
  shown: Shown,
  preview: Option.Option<CartPreview>
): ReadonlyMap<SilpoProductId, ProposedProduct> => {
  const titles = new Map([
    ...shown.products,
    ...matches.flatMap((match) => match.candidates).map((product) => [product.productId, product.title] as const)
  ])
  const seen = [...titles].map(([productId, title]): readonly [SilpoProductId, ProposedProduct] => {
    const offer = shown.offers.get(productId)
    return [productId, { productId, title, ...(offer === undefined ? {} : { offer }) }]
  })
  const kept = Option.match(preview, { onNone: () => [], onSome: ({ products }) => products })
  return new Map([...seen, ...kept.map((product) => [product.productId, product] as const)])
}

const describeCart = (
  cart: ProposedCart,
  products: ReadonlyMap<SilpoProductId, ProposedProduct>,
  { t }: Words
): Option.Option<Description> =>
  Option.map(proposedLines(cart, products), (lines) => ({
    label: lines.every(({ effect }) => effect._tag === "Removed")
      ? t.chat.proposal.cartClear
      : t.chat.proposal.cartChange,
    lines: [],
    cart: lines
  }))

type NoteChange = Extract<ProposedChange, { readonly tool: "update_kitchen_notes" }>["input"]["change"]

const describeNote = (
  note: NoteChange,
  notes: ReadonlyMap<KitchenNoteId, string>,
  { t }: Words
): Option.Option<Description> => {
  const proposal = t.chat.proposal
  const textOf = (id: KitchenNoteId) => Option.fromUndefinedOr(notes.get(id))
  switch (note._tag) {
    case "Add":
      return Option.some(described(proposal.addNote(note.text)))
    case "Edit":
      return Option.map(textOf(note.id), (old) => described(proposal.editNote(old), proposal.newNote(note.text)))
    case "Remove":
      return Option.map(textOf(note.id), (old) => described(proposal.removeNote(old)))
  }
}

const describePantry = (changes: readonly NamedPantryChange[], words: Words): Description => {
  const { t } = words
  const listed = (part: readonly NamedPantryChange[]) => part.map((change) => change.name).join(", ")
  const cleared = changes.filter(
    (change) =>
      change._tag === "Remove" ||
      (change._tag === "Use" && change.used === "all") ||
      (change._tag === "Set" && change.level === "out")
  )
  // The label names what goes; the lines name every food the button changes.
  const label =
    cleared.length > 0 ? t.chat.proposal.pantryClear(listed(cleared)) : t.chat.proposal.pantry(listed(changes))
  const kinds = {
    Add: "added",
    Use: "used",
    Set: "set",
    Remove: "removed",
    AddMade: "added",
    Describe: "set"
  } as const
  return described(label, ...changes.map((change) => `${t.chatCards.pantry.kinds[kinds[change._tag]]}: ${change.name}`))
}

type Mark = Extract<ProposedChange, { readonly tool: "mark_meal_slot" }>["input"]

/** What a state says of a meal: where it stands, and every word it would keep. */
const stateLines = (state: MealStateInput, { t }: Words): readonly string[] => {
  switch (state._tag) {
    case "Uncooked":
      return [t.plan.states.Uncooked]
    case "Prepped":
      return [t.plan.states.Prepped, ...state.steps.map((step, index) => `${String(index + 1)}. ${step.text}`)]
    case "Cooked":
      return [t.plan.states.Cooked, ...Option.toArray(Option.map(state.reheat, (note) => t.plan.toReheat(note)))]
  }
}

/** The food that would be set aside, which replaces what is; none of it releases everything. */
const asideLines = (reserve: readonly NamedReservation[], words: Words): readonly string[] => {
  const proposal = words.t.chat.proposal
  return reserve.length === 0
    ? [proposal.nothingAside]
    : reserve.map(({ name, amount }) =>
        proposal.aside(words.t.plan.finishing.food(formatAmount(words.t, words.locale, amount), name))
      )
}

const describeMark = (input: Mark, known: Known, words: Words): Option.Option<Description> => {
  const proposal = words.t.chat.proposal
  return Option.flatMap(known.week, (week) => {
    const slot = week.slots.map((view) => view.slot).find((candidate) => candidate.id === input.slotId)
    if (slot === undefined) return Option.none()
    const label = (): Option.Option<(dish: string, at: string) => string> => {
      if (input.eaten !== null) return Option.some(input.eaten ? proposal.markEaten : proposal.markNotEaten)
      if (input.state !== null) return Option.some(proposal.markState)
      return input.reserve === null ? Option.none() : Option.some(proposal.setAside)
    }
    const movesFood = (input.reserve ?? slot.reserved).length > 0 && input.eaten !== null
    const title = Option.flatMap(slot.recipeId, (id) => titleOf(known, id))
    return Option.map(Option.all([label(), title]), ([say, dish]) =>
      described(
        say(dish, slotName({ ...slot, weekStart: input.weekStart }, words)),
        ...(input.state === null ? [] : stateLines(input.state, words)),
        ...(input.reserve === null ? [] : asideLines(input.reserve, words)),
        ...(movesFood ? [input.eaten ? proposal.eatenTakes : proposal.uneatenReturns] : [])
      )
    )
  })
}

/** What the conversation has shown: a note's words, a suggestion's dish and Silpo's product names. */
export interface Shown {
  readonly products: ReadonlyMap<SilpoProductId, string>
  /** Price and pack of the products whose cards were shown. */
  readonly offers: ReadonlyMap<SilpoProductId, ProductOffer>
  readonly notes: ReadonlyMap<KitchenNoteId, string>
  readonly suggestions: ReadonlyMap<ChatCardId, string>
}

/** The change in words, or none when its target cannot be named. */
export const describeChange = (
  change: ProposedChange,
  known: Known,
  shown: Shown,
  words: Words,
  preview: Option.Option<CartPreview> = Option.none()
): Option.Option<Description> => {
  const { t, locale } = words
  const proposal = t.chat.proposal
  switch (change.tool) {
    case "save_suggestion":
      return Option.map(Option.fromUndefinedOr(shown.suggestions.get(change.input.cardId)), (title) =>
        described(proposal.saveSuggestion(title))
      )
    case "delete_recipe":
      return Option.map(titleOf(known, change.input.id), (title) => described(proposal.deleteRecipe(title)))
    case "set_meal_slot": {
      const { recipeId, servings } = change.input
      return Option.flatMap(known.week, (week) => {
        const slot = slotName(change.input, words)
        const taken = occupants(week, change.input)
        if (recipeId === null) return Option.some(described(proposal.clearSlot(slot, namesOf(taken, known, words))))
        const replaced = namesOf(
          taken.filter((current) => !Option.contains(current.recipeId, recipeId)),
          known,
          words
        )
        return Option.map(titleOf(known, recipeId), (title) =>
          described(
            replaced === "" ? proposal.addToSlot(title, slot) : proposal.replaceInSlot(replaced, title, slot),
            t.plan.servingsCount(servings)
          )
        )
      })
    }
    case "remove_meal_slot":
      return Option.flatMap(known.week, (week) => {
        const taken = occupants(week, change.input)
        return taken.length === 0
          ? Option.none()
          : Option.some(described(proposal.clearSlot(slotName(change.input, words), namesOf(taken, known, words))))
      })
    case "mark_meal_slot":
      return describeMark(change.input, known, words)
    case "generate_shopping_list":
      return Option.some(
        described(proposal.rebuildList(weekRange(locale, change.input.weekStart)), proposal.rebuildHint)
      )
    case "update_shopping_list_items": {
      const { listId, version, items } = change.input
      // A change written against another version of the list would be compared with the wrong lines.
      const current = Option.filter(known.list, (list) => list.id === listId && list.version === version)
      return Option.flatMap(current, (list) => describeList(list, items, words))
    }
    case "silpo_sync_cart":
      return describeCart(change.input, knownProducts(known.matches, shown, preview), words)
    case "update_kitchen_notes":
      return describeNote(change.input.change, shown.notes, words)
    case "import_recipe_from_url":
      return Option.some(described(proposal.importUrl(change.input.url)))
    case "import_recipe_from_photo":
      return Option.some(described(proposal.importPhoto))
    case "update_pantry":
      return Option.some(describePantry(change.input.changes, words))
  }
}
