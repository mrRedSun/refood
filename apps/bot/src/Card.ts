import {
  type Amount,
  type ChatCard,
  clipText,
  type Confidence,
  type Heat,
  type Ingredient,
  type IsoDate,
  type Locale,
  cartEstimate,
  type CartPreview,
  lineCost,
  type ProductOffer,
  proposedLines,
  type ProposedLine,
  type ProposedProduct,
  type SilpoProductId,
  pantryChangeKind,
  energyFigure,
  pantryDisplayAmount,
  type PantryLineChange,
  PantryPlace,
  type PantryShown,
  type PantryStock,
  type ProductCandidate,
  ProposedCart,
  type ProposedAction,
  productTitles,
  type ProductSearch,
  type RecipeContent,
  type RecipeImage,
  type RecipeStep,
  type FoodLookup,
  servingTotal,
  stepSentence,
  type ToolCard,
  uncountedLines
} from "@refood/domain"
import type { ImportDraft, RecipeDetails } from "@refood/importer"
import { DateTime, Option, Schema } from "effect"
import { type Messages, messages } from "./Messages.ts"
import { escapeHtml, telegramLimit } from "./Text.ts"

const clip = (text: string, limit: number) => clipText(text, limit, { measure: "utf16", ellipsis: "…" })

/**
 * Free text made safe for one line. Escaping can multiply its length, so a text that grows too long
 * for a message is cut shorter rather than sent in a line Telegram would refuse.
 */
const safe = (text: string, limit: number): string => {
  const escaped = escapeHtml(clip(text, limit))
  return escaped.length <= telegramLimit - 500 ? escaped : escapeHtml(clip(text, 500))
}

const formatAmount = (amount: Amount, locale: Locale): string =>
  `${new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(amount.quantity)} ${messages[locale].units[amount.unit]}`

const confidenceNote = (confidence: Confidence, text: Messages): Option.Option<string> => {
  switch (confidence._tag) {
    case "FromSource":
      return Option.none()
    case "FromFrame":
      return Option.some(confidence.media === "photo" ? text.fromPhoto : text.fromFrame)
    case "Estimated":
      return Option.some(text.estimate)
  }
}

const ingredientLine = (ingredient: Ingredient, locale: Locale): string => {
  const text = messages[locale]
  const amount = Option.match(ingredient.amount, {
    onNone: () => "",
    onSome: (value) => ` — ${formatAmount(value, locale)}`
  })
  const asides = [
    ...(ingredient.note === undefined ? [] : [ingredient.note]),
    ...(ingredient.optional === true ? [text.optional] : []),
    ...((ingredient.substitutes?.length ?? 0) === 0
      ? []
      : [text.substitutes((ingredient.substitutes ?? []).join(", "))]),
    ...(ingredient.asWritten === undefined ? [] : [text.asWritten(ingredient.asWritten)])
  ]
  const aside = asides.length === 0 ? "" : `, ${safe(asides.join("; "), 300)}`
  const note = Option.match(
    Option.flatMap(ingredient.confidence, (confidence) => confidenceNote(confidence, text)),
    { onNone: () => "", onSome: (value) => ` <i>(${escapeHtml(value)})</i>` }
  )
  return `• ${safe(ingredient.name, 120)}${escapeHtml(amount)}${aside}${note}`
}

/** The ingredient lines, with a heading wherever the part of the dish changes. */
const ingredientLines = (ingredients: readonly Ingredient[], locale: Locale): readonly string[] =>
  ingredients.flatMap((ingredient, index) => [
    ...(ingredient.group !== undefined && ingredient.group !== ingredients[index - 1]?.group
      ? [`<i>${safe(ingredient.group, 120)}</i>`]
      : []),
    ingredientLine(ingredient, locale)
  ])

const heatText = (heat: Heat, text: Messages): string =>
  heat._tag === "Hob"
    ? text.hob[heat.level]
    : heat.appliance === "airFryer"
      ? text.airFryer(heat.celsius)
      : text.oven(heat.celsius)

const stepLines = (
  step: RecipeStep,
  index: number,
  ingredients: readonly Ingredient[],
  locale: Locale,
  written: Locale
): readonly string[] => {
  const text = messages[locale]
  const timing = [
    ...(step.heat === undefined ? [] : [heatText(step.heat, text)]),
    ...Option.match(step.timerSeconds, {
      onNone: () => [],
      onSome: (seconds) => [text.minutes(Math.ceil(seconds / 60))]
    })
  ]
  const uses = (step.uses ?? []).flatMap((use) => {
    const name = ingredients[use.ingredient]?.name
    return name === undefined ? [] : [use.amount === undefined ? name : `${name} ${formatAmount(use.amount, locale)}`]
  })
  const title = step.title === undefined ? "" : `<b>${safe(step.title, 120)}</b>. `
  return [
    `${(index + 1).toString()}. ${title}${safe(stepSentence(step, written), 1500)}${timing.length === 0 ? "" : ` <i>(${escapeHtml(timing.join(", "))})</i>`}`,
    ...(uses.length === 0 ? [] : [`<i>${safe(text.inStep(uses.join(", ")), 500)}</i>`]),
    ...(step.doneWhen === undefined ? [] : [`<i>${safe(text.doneWhen(step.doneWhen), 500)}</i>`])
  ]
}

/** What a message shows of a Recipe: an import's draft, or the content of a chat card. */
type ShownRecipe = Pick<ImportDraft, "title" | "locale" | "servings" | "ingredients" | "steps"> & RecipeDetails

/** One person's calories. None when the servings are not known, since only a total could be given. */
const energyLines = (recipe: ShownRecipe, locale: Locale, foods: FoodLookup): readonly string[] => {
  const text = messages[locale]
  if (recipe.ingredients.length === 0 || Option.isNone(recipe.servings)) {
    return []
  }
  const serving = servingTotal(
    { ingredients: recipe.ingredients, steps: recipe.steps, servings: recipe.servings.value },
    foods
  )
  const missing = uncountedLines(serving)
  return [
    [
      ...Option.toArray(Option.map(energyFigure(locale, serving), text.energy)),
      ...(missing === 0 ? [] : [text.notCounted(missing)])
    ].join(" · ")
  ]
}

const headerLines = (recipe: ShownRecipe, locale: Locale, foods: FoodLookup): readonly string[] => {
  const text = messages[locale]
  const times = (
    [
      [recipe.prepMinutes, text.prepTime],
      [recipe.cookMinutes, text.cookTime],
      [recipe.totalMinutes, text.totalTime]
    ] as const
  ).flatMap(([minutes, label]) => (minutes === undefined ? [] : [label(text.minutes(minutes))]))
  return [
    `<b>${safe(recipe.title, 200)}</b>`,
    ...(recipe.description === undefined ? [] : [safe(recipe.description, 600)]),
    ...(times.length === 0 ? [] : [escapeHtml(times.join(" · "))]),
    ...Option.match(recipe.servings, { onNone: () => [], onSome: (count) => [text.servings(count)] }),
    ...energyLines(recipe, locale, foods),
    ...((recipe.equipment?.length ?? 0) === 0 ? [] : [safe(text.equipment((recipe.equipment ?? []).join(", ")), 500)])
  ]
}

/** Ingredients, then the numbered method, then tips and storage. Every line is complete markup. */
const bodyLines = (recipe: ShownRecipe, locale: Locale): readonly string[] => {
  const text = messages[locale]
  return [
    ...(recipe.ingredients.length > 0 ? [`\n<b>${text.ingredients}</b>`] : []),
    ...ingredientLines(recipe.ingredients, locale),
    ...(recipe.steps.length > 0 ? [`\n<b>${text.method}</b>`] : []),
    ...recipe.steps.flatMap((step, index) => stepLines(step, index, recipe.ingredients, locale, recipe.locale)),
    ...((recipe.tips?.length ?? 0) === 0 ? [] : [`\n<b>${text.tips}</b>`]),
    ...(recipe.tips ?? []).map((tip) => `• ${safe(tip, 600)}`),
    ...(recipe.storage === undefined ? [] : [`\n<b>${text.storage}</b>`, safe(recipe.storage, 600)])
  ]
}

/** Whole lines joined into as few messages as hold them. */
const inMessages = (lines: readonly string[]): readonly string[] =>
  lines.reduce<readonly string[]>((messages, line) => {
    const last = messages.at(-1)
    return last === undefined || last.length + line.length + 1 > telegramLimit
      ? [...messages, line.replace(/^\n/u, "")]
      : [...messages.slice(0, -1), `${last}\n${line}`]
  }, [])

/** A chat card's Recipe, whole, as HTML messages. */
export const renderRecipeMessages = (content: RecipeContent, locale: Locale, foods: FoodLookup): readonly string[] => {
  const recipe: ShownRecipe = { ...content, servings: Option.some(content.servings) }
  return inMessages([...headerLines(recipe, locale, foods), ...bodyLines(recipe, locale)])
}

/** An author and a link are required under an attribution license and optional otherwise. */
const stated = (value: string | Option.Option<string>): string | null =>
  typeof value === "string" ? value : Option.getOrNull(value)

/** The caption of a dish photo: the title, and the credit its license asks for. */
export const photoCaption = (title: string, photo: RecipeImage, locale: Locale): string => {
  const author = stated(photo.author)
  const url = stated(photo.sourceUrl)
  // A link too long to keep whole is left out rather than cut.
  const link = url === null || url.length > 500 ? null : escapeHtml(url)
  const address = link === null ? [] : [link]
  // Pixabay is credited with its name as the link; another license is named beside the address.
  const license =
    photo.license === "uploaded"
      ? address
      : photo.license === "Pixabay"
        ? [link === null ? photo.license : `<a href="${link}">${photo.license}</a>`]
        : [photo.license, ...address]
  const credit = [...(author === null ? [] : [escapeHtml(clip(author, 200))]), ...license].join(" · ")
  return [
    `<b>${escapeHtml(clip(title, 100))}</b>`,
    ...(credit === "" ? [] : [messages[locale].photoCredit(credit)])
  ].join("\n")
}

/** The most lines one short card adds to a reply. */
const maxCardLines = 30

const listed = (heading: string, lines: readonly string[]): string =>
  [heading, ...lines.slice(0, maxCardLines), ...(lines.length > maxCardLines ? ["…"] : [])].join("\n")

const dayName = (weekStart: string, day: number, locale: Locale): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    DateTime.toDateUtc(DateTime.add(DateTime.makeUnsafe(weekStart), { days: day }))
  )

/** "Mon, 4 Jan". */
const dayText = (date: IsoDate, locale: Locale): string =>
  new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    DateTime.toDateUtc(DateTime.makeUnsafe(date))
  )

const decodeCart = Schema.decodeUnknownOption(ProposedCart)

/** What the reply says beside a proposed change, and whether it gets a button. */
export type Offer =
  | { readonly _tag: "Button" }
  /** A cart change, with every product it would change. */
  | { readonly _tag: "Listed"; readonly text: string }
  /** A cart change with a product nobody can name, which is not to be applied. */
  | { readonly _tag: "Unnamed"; readonly text: string }

/** A proposed change's products as the reply lists them: amount, price and what it comes to. */
const cartText = (lines: readonly ProposedLine[], locale: Locale): string => {
  const text = messages[locale]
  const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 })
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: "UAH" })
  const quantity = (value: number, offer: Option.Option<ProductOffer>): string =>
    Option.match(offer, {
      onNone: () => number.format(value),
      onSome: ({ weighted }) => (weighted ? text.cartKilos : text.cartPieces)(number.format(value))
    })
  const line = ({ effect, offer, title }: ProposedLine): string => {
    const of = (value: number) => quantity(value, offer)
    const cost = effect.to === 0 ? Option.none() : Option.flatMap(offer, (found) => lineCost(found, effect.to))
    const price = Option.match(
      Option.filter(offer, (found) => found.price > 0),
      {
        onNone: () => "",
        onSome: ({ price: one, weighted }) => ` × ${weighted ? text.cartPerKg(money.format(one)) : money.format(one)}`
      }
    )
    const sum = Option.match(cost, {
      onNone: () => "",
      onSome: ({ kopiykas }) => ` = ${money.format(kopiykas / 100)}`
    })
    switch (effect._tag) {
      case "Removed":
        return `• ${text.cartRemove(title)}${Option.match(effect.from, {
          onNone: () => "",
          onSome: (from) => ` (${text.cartWas(of(from))})`
        })}`
      case "Added":
        return `• ${text.cartAdd(title)} — ${of(effect.to)}${price}${sum}`
      case "Changed":
        return `• ${title} — ${of(effect.from)} → ${of(effect.to)}${price}${sum}`
      case "Set":
        return `• ${title} — ${of(effect.to)}${price}${sum}`
      case "AtLeast":
        return `• ${title} — ${text.cartAtLeast(of(effect.to))}${price}${sum}`
      case "Unchanged":
        return `• ${title} — ${text.cartUnchanged(of(effect.to))}${price}${sum}`
    }
  }
  const { kopiykas, priced, unpriced } = cartEstimate(lines)
  return [
    text.cartProposed,
    // Every line, however long: a product left out would be changed unseen.
    ...lines.map(line),
    ...(priced === 0 ? [] : [text.cartTotal(money.format(kopiykas / 100))]),
    ...(priced > 0 && unpriced > 0 ? [text.cartUnpriced(unpriced)] : [])
  ].join("\n")
}

export const offerOf = (
  action: ProposedAction,
  cards: readonly ChatCard[],
  locale: Locale,
  preview?: CartPreview
): Offer => {
  if (action.tool !== "silpo_sync_cart") return { _tag: "Button" }
  const products = new Map<SilpoProductId, ProposedProduct>([
    ...[...productTitles(cards)].map(([productId, title]) => [productId, { productId, title }] as const),
    ...(preview?.products ?? []).map((product) => [product.productId, product] as const)
  ])
  return Option.match(
    Option.flatMap(decodeCart(action.input), (cart) => proposedLines(cart, products)),
    {
      onNone: (): Offer => ({ _tag: "Unnamed", text: messages[locale].cartUnnamed }),
      onSome: (lines): Offer => ({ _tag: "Listed", text: cartText(lines, locale) })
    }
  )
}

/**
 * A card that reads as a few lines of plain text in the reply. A Recipe is sent on its own, and what a
 * photo showed is applied in the app.
 */
export type ShortCard = Exclude<
  ToolCard,
  { readonly _tag: "Recipe" | "Suggestion" | "Products" | "CartNames" | "Proposal" | "PantryPhoto" }
>

/** How many products of each search are listed when a reply made several, and when it made very many. */
const perSearch = 3
const manySearches = { above: 6, perSearch: 1 }

const productLine = (product: ProductCandidate, locale: Locale): string => {
  const price = new Intl.NumberFormat(locale, { style: "currency", currency: "UAH" }).format(product.price)
  const stock = product.inStock ? "" : ` (${messages[locale].outOfStock})`
  return `• ${product.title} — ${price} / ${product.unit}${stock}`
}

/** A reply's product searches, as one list with a part for each. */
export const searchesText = (searches: readonly ProductSearch[], locale: Locale): string =>
  listed(
    messages[locale].products,
    searches.flatMap(({ products, query }) =>
      searches.length === 1
        ? products.map((product) => productLine(product, locale))
        : [
            ...Option.match(query, { onNone: () => [], onSome: (asked) => [`${asked}:`] }),
            ...products
              .slice(0, searches.length > manySearches.above ? manySearches.perSearch : perSearch)
              .map((product) => productLine(product, locale))
          ]
    )
  )

const stockText = (stock: PantryStock, locale: Locale): string =>
  stock._tag === "Staple"
    ? messages[locale].stapleLevels[stock.level]
    : formatAmount(pantryDisplayAmount(stock.amount), locale)

/** One change: what happened, to what, and the amounts or places before and after. */
const pantryChangeLine = (change: PantryLineChange, locale: Locale): string => {
  const text = messages[locale]
  const head = `• ${text.pantryKinds[pantryChangeKind(change)]}:`
  switch (change._tag) {
    case "Added":
      return `${head} ${change.after.name} — ${stockText(change.after.stock, locale)}`
    case "Removed": {
      const short = Option.match(change.shortBy, {
        onNone: () => "",
        onSome: (amount) => ` (${text.pantryShort(formatAmount(pantryDisplayAmount(amount), locale))})`
      })
      return `${head} ${change.before.name} — ${stockText(change.before.stock, locale)}${short}`
    }
    case "Changed": {
      const { before, after } = change
      const name = before.name === after.name ? after.name : `${before.name} → ${after.name}`
      const [was, is] = [stockText(before.stock, locale), stockText(after.stock, locale)]
      const moved =
        before.place === after.place ? "" : ` (${text.pantryPlaces[before.place]} → ${text.pantryPlaces[after.place]})`
      return `${head} ${name} — ${was === is ? is : `${was} → ${is}`}${moved}`
    }
  }
}

const pantryText = (shows: PantryShown, locale: Locale): string => {
  const text = messages[locale]
  if (shows._tag === "Changes") {
    return listed(
      text.pantryChanged,
      shows.changes.map((change) => pantryChangeLine(change, locale))
    )
  }
  const lines = PantryPlace.literals.flatMap((place) => {
    const items = shows.items.filter((item) => item.place === place)
    return items.length === 0
      ? []
      : [`${text.pantryPlaces[place]}:`, ...items.map((item) => `• ${item.name} — ${stockText(item.stock, locale)}`)]
  })
  return listed(text.pantryContents, lines.length === 0 ? [text.pantryEmpty] : lines)
}

export const cardText = (card: ShortCard, locale: Locale): string => {
  const text = messages[locale]
  switch (card._tag) {
    case "RecipeList":
      return listed(
        text.recipeList,
        card.recipes.map((recipe) =>
          recipe.totalMinutes === undefined
            ? `• ${recipe.title}`
            : `• ${recipe.title} — ${text.minutes(recipe.totalMinutes)}`
        )
      )
    case "WeeklyPlan": {
      const planned = card.slots.flatMap((slot) =>
        Option.match(slot.recipe, {
          onNone: () => [],
          onSome: ({ title }) => [
            `• ${dayName(card.weekStart, slot.day, locale)}, ${text.meals[slot.meal]} — ${title} (${text.servings(slot.servings)})`
          ]
        })
      )
      return listed(text.weekPlan(card.weekStart), planned.length === 0 ? [text.emptyPlan] : planned)
    }
    case "MealPrep":
      return listed(text.mealPrep(card.title, dayText(card.cookOn, locale), text.minutes(card.totalMinutes)), [
        ...card.dishes.map(({ days, finished, name }) => {
          const on = days.length === 0 ? "" : ` — ${days.map((date) => dayText(date, locale)).join("; ")}`
          return `${finished ? "✓" : "•"} ${name}${on}`
        })
      ])
    case "ShoppingList": {
      const items = card.items.map((item) => {
        const amount = Option.match(item.amount, {
          onNone: () => "",
          onSome: (value) => ` — ${formatAmount(value, locale)}`
        })
        return `${item.checked ? "✓" : "•"} ${item.name}${amount}`
      })
      return listed(text.shoppingList, items.length === 0 ? [text.emptyShoppingList] : items)
    }
    case "CartChange": {
      const added = card.diff.filter((change) => change.from === 0).length
      const removed = card.diff.filter((change) => change.to === 0).length
      return listed(
        text.cartCard(added, removed, card.diff.length - added - removed),
        card.diff.map(({ from, productId, title, to, unit }) => {
          const amount = (quantity: number) => {
            const figure = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(quantity)
            return unit === undefined ? figure : `${figure} ${text.cartUnits[unit]}`
          }
          return `• ${title ?? productId}: ${amount(from)} → ${amount(to)}`
        })
      )
    }
    case "KitchenNote":
      return text.noteCard(card.text)
    case "ImportJob":
      return text.importCard
    case "Pantry":
      return pantryText(card.shows, locale)
    case "WeekDraft": {
      const { weekStart, entries } = card.draft
      // The hint goes above the dishes, which a long week cuts short.
      return listed(
        `${text.weekDraft(weekStart)}\n${text.weekDraftHint}`,
        entries.map(({ day, meal, dish }) => {
          const name = dish._tag === "Note" ? dish.text : dish.title
          return `• ${dayName(weekStart, day, locale)}, ${text.meals[meal]} — ${name}`
        })
      )
    }
  }
}

/**
 * A draft as one Telegram message in HTML. Whole lines are added while they fit, so markup is
 * never cut; the budget counts the markup too, which is stricter than Telegram's own count.
 */
export const renderRecipeCard = (draft: ImportDraft, locale: Locale, footnote: string, foods: FoodLookup): string => {
  const text = messages[locale]
  const header = headerLines(draft, locale, foods)
  const body = bodyLines(draft, locale)
  // A link too long to keep whole is left out rather than cut.
  const link = Option.filter(draft.sourceUrl, (url) => url.length <= 500)
  const footer = [
    "",
    ...draft.grounding.slice(0, 3).map((source) => `<i>${escapeHtml(text.grounded(clip(source.title, 100)))}</i>`),
    ...Option.match(link, { onNone: () => [], onSome: (url) => [`${text.source}: ${escapeHtml(url)}`] }),
    ...(footnote === "" ? [] : [escapeHtml(footnote)])
  ]
  const shortened = `<i>${text.shortened}</i>`
  const reserved = [...header, ...footer, shortened].join("\n").length + 1
  const kept: string[] = []
  let used = reserved
  for (const line of body) {
    if (used + line.length + 1 > telegramLimit) {
      break
    }
    kept.push(line)
    used += line.length + 1
  }
  return [...header, ...kept, ...(kept.length < body.length ? [shortened] : []), ...footer].join("\n")
}
