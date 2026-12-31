/** A complete suggestion, as the model writes one. */
export const omelette = (title = "Omelette") => ({
  title,
  locale: "en",
  servings: 1,
  description: "A soft omelette.",
  prepMinutes: 3,
  cookMinutes: 4,
  totalMinutes: 7,
  equipment: ["frying pan, 20 cm"],
  storage: "Eat at once.",
  ingredients: [
    { name: "eggs", quantity: 2, unit: "piece" },
    { name: "salt", quantity: 2, unit: "g" }
  ],
  steps: [
    {
      title: "Cook",
      text: "Beat the eggs with the salt and fry.",
      minutes: 4,
      heat: { _tag: "Hob", level: "medium" },
      doneWhen: "The top is just set.",
      uses: [
        { ingredient: "Eggs", quantity: 2 },
        { ingredient: "salt", quantity: 2 }
      ]
    }
  ]
})

export const suggest = (recipe: unknown) => ["suggest_recipe", recipe] as const
