import { Option } from "effect"
import { Confidence } from "./Confidence.ts"
import { type Amount, dimensionOf, PositiveQuantity, toBase, type Unit } from "./Quantity.ts"
import type { Ingredient } from "./Recipe.ts"

// The one unit rule, for every screen, message, import and ShoppingList: what is counted is in
// pieces, other solids are in grams and liquids in millilitres. Spoons and cups are converted with
// ingredient-specific densities, and stay as written when none is known.

/** The units an amount is shown and written in. */
export const kitchenUnits: readonly Unit[] = ["g", "ml", "piece"]

export const isKitchenUnit = (unit: Unit): boolean => kitchenUnits.includes(unit)

type Matter = { readonly _tag: "Liquid" } | { readonly _tag: "Solid"; readonly gramsPerMl: number }

const liquid: Matter = { _tag: "Liquid" }
const solid = (gramsPerMl: number): Matter => ({ _tag: "Solid", gramsPerMl })

/** A word, or the start of one, in either language. */
const word = (pattern: string): RegExp => new RegExp(String.raw`(?<!\p{L})(?:${pattern})`, "iu")

/** Looked up in order, so a name that also holds a later word ("sour cream", "peanut butter") comes first. */
const matters: readonly (readonly [RegExp, Matter])[] = [
  [word("sour cream|сметан"), solid(1)],
  [word("cream cheese|cottage cheese|curd|кисломолочн|вершковий сир|крем-сир"), solid(1)],
  [word("peanut butter|арахісов\\p{L}* паст"), solid(1.1)],
  [word("butter(?!milk)|вершков\\p{L}* масл|масл\\p{L}* вершков|margarine|маргарин"), solid(0.95)],
  [word("tomato paste|томатн\\p{L}* паст"), solid(1.1)],
  [word("powdered sugar|icing sugar|цукров\\p{L}* пудр"), solid(0.5)],
  [word("sugar|цукор|цукр"), solid(0.85)],
  [word("flour|борошн"), solid(0.53)],
  [word("salt(?![a-z])|сіль(?!\\p{L})|солі(?!\\p{L})"), solid(1.2)],
  [word("honey|мед(?!\\p{L})|меду"), solid(1.42)],
  [word("rice(?! vinegar| milk)|рис(?!\\p{L})|рису"), solid(0.8)],
  [word("oats?(?!\\p{L})|oatmeal|rolled oats|вівсян"), solid(0.38)],
  [word("cocoa|какао"), solid(0.45)],
  [word("starch|крохмал"), solid(0.6)],
  [word("baking powder|розпушувач"), solid(0.9)],
  [word("baking soda|bicarbonate|сод[аи](?!\\p{L})"), solid(1.1)],
  [word("yeast|дріжд"), solid(0.6)],
  [word("semolina|манн"), solid(0.7)],
  [word("buckwheat|гречк|гречан"), solid(0.75)],
  [word("lentil|сочевиц"), solid(0.8)],
  [word("bread ?crumbs|сухар"), solid(0.45)],
  [word("yog(?:h)?urt|йогурт"), solid(1.03)],
  [word("mayonnaise|майонез"), solid(0.95)],
  [word("mustard|гірчиц"), solid(1.05)],
  [word("ketchup|кетчуп"), solid(1.15)],
  [word("jam(?!\\p{L})|варенн|джем"), solid(1.3)],
  [word("grated|parmesan|тертий|пармезан"), solid(0.4)],
  [word("walnut|almond|hazelnut|nuts?(?!\\p{L})|горіх|мигдал"), solid(0.6)],
  [word("raisin|родзин"), solid(0.65)],
  [word("cinnamon|paprika|cumin|turmeric|ground|кориц|паприк|кмин|куркум|мелен"), solid(0.5)],
  [word("parsley|dill(?!\\p{L})|cilantro|basil|петрушк|кроп|кріп|кінз|базилік|зелен(?:ь|і)(?!\\p{L})"), solid(0.25)],
  [word("water|вод[аи](?!\\p{L})|окроп"), liquid],
  [word("milk|buttermilk|молок|kefir|кефір|ряжанк"), liquid],
  [word("cream(?!\\p{L})|вершк(?:и|ів)(?!\\p{L})"), liquid],
  [word("broth|stock(?!\\p{L})|бульйон"), liquid],
  [word("oil(?!\\p{L})|олі[яї]|оливков\\p{L}* олі"), liquid],
  [word("juice|сік(?!\\p{L})|соку"), liquid],
  [word("vinegar|оцет|оцт"), liquid],
  [word("wine|вин[оа](?!\\p{L})"), liquid],
  [word("sauce|соус|syrup|сироп|passata"), liquid]
]

const matterOf = (name: string): Option.Option<Matter> =>
  Option.map(Option.fromNullishOr(matters.find(([pattern]) => pattern.test(name))), ([, matter]) => matter)

/** Whole grams and millilitres, with a decimal only for the smallest amounts. */
export const roundedAmount = (value: number): number => (value >= 10 ? Math.round(value) : Math.round(value * 10) / 10)

const measured = (quantity: number, unit: Unit): Option.Option<Amount> =>
  quantity >= 0.001 && quantity <= 1_000_000
    ? Option.some({ quantity: PositiveQuantity.make(quantity), unit })
    : Option.none()

/** Whether converting out of `unit` is a judgement about the ingredient, and not plain metric. */
const isKitchenMeasure = (unit: Unit): boolean =>
  unit === "tsp" || unit === "tbsp" || unit === "cup" || unit === "glass"

/**
 * The amount of an ingredient called `name` in pieces, grams or millilitres, or none when it is a
 * spoon or cup of something whose density is not known.
 */
export const toKitchenAmount = (amount: Amount, name: string): Option.Option<Amount> => {
  if (isKitchenUnit(amount.unit)) {
    return Option.some(amount)
  }
  const base = toBase(amount)
  if (dimensionOf(amount.unit) !== "volume" || !isKitchenMeasure(amount.unit)) {
    return measured(base.quantity, base.unit)
  }
  return Option.flatMap(matterOf(name), (matter) =>
    matter._tag === "Liquid"
      ? measured(roundedAmount(base.quantity), "ml")
      : measured(roundedAmount(base.quantity * matter.gramsPerMl), "g")
  )
}

/**
 * The ingredient with its amount in kitchen units, keeping what the source wrote beside it. A
 * converted spoon or cup is `Estimated`, since it rests on a typical density. An amount that
 * cannot be converted sensibly stays as it was given.
 */
export const inKitchenUnits = (ingredient: Ingredient): Ingredient => {
  if (Option.isNone(ingredient.amount) || isKitchenUnit(ingredient.amount.value.unit)) {
    return ingredient
  }
  const source = ingredient.amount.value
  return Option.match(toKitchenAmount(source, ingredient.name), {
    onNone: () => ingredient,
    onSome: (amount) => {
      const asWritten = ingredient.asWritten ?? `${String(source.quantity)} ${source.unit}`
      return {
        ...ingredient,
        amount: Option.some(amount),
        asWritten,
        confidence: isKitchenMeasure(source.unit)
          ? Option.some(Confidence.cases.Estimated.make({ basis: `converted from ${asWritten}` }))
          : ingredient.confidence
      }
    }
  })
}
