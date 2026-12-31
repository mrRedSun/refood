import { Effect } from "effect"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"

/**
 * The schema of v1's catalogue file, as telegram-recipe-bot's tools/catalog/build.py writes it, so
 * the adapter is tested against the same layout as the production file.
 */
const v1Schema = `
  CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL);
  CREATE TABLE recipes(id INTEGER PRIMARY KEY,title TEXT NOT NULL,ingredients TEXT NOT NULL,
    steps TEXT NOT NULL,url TEXT NOT NULL,dataset TEXT NOT NULL,license TEXT NOT NULL,fingerprint TEXT UNIQUE NOT NULL);
  CREATE VIRTUAL TABLE recipe_fts USING fts5(title,ingredients,content='recipes',content_rowid='id',tokenize='porter unicode61');
`

export interface FixtureRecipe {
  readonly id: number
  readonly title: string
  readonly ingredients: readonly string[]
  readonly steps: readonly string[]
}

/** Invented recipes. Ids are spaced out so a test that confuses ids with positions fails. */
export const fixtureRecipes: readonly FixtureRecipe[] = [
  {
    id: 101,
    title: "Sunday Tomato Soup",
    ingredients: ["tomatoes", "yellow onion", "garlic", "vegetable broth", "basil"],
    steps: ["Soften the onion and garlic.", "Add the tomatoes and broth and simmer.", "Blend with the basil."]
  },
  {
    id: 102,
    title: "Charred Tomato Salsa",
    ingredients: ["tomato", "jalapeno", "white onion", "cilantro", "lime juice"],
    steps: ["Char the tomato and jalapeno.", "Chop everything and season with lime."]
  },
  {
    id: 103,
    title: "Butter Chicken",
    ingredients: ["chicken thighs", "butter", "tomato puree", "garam masala", "cream", "ginger"],
    steps: ["Brown the chicken.", "Melt the butter with the spices.", "Simmer with the puree and cream."]
  },
  {
    id: 104,
    title: "Brown Butter Cookies",
    ingredients: ["butter", "brown sugar", "flour", "egg", "vanilla"],
    steps: ["Brown the butter and let it cool.", "Mix in the rest and bake."]
  },
  {
    id: 105,
    title: "Garlic Butter Prawns",
    ingredients: ["prawns", "butter", "garlic", "parsley", "lemon"],
    steps: ["Melt the butter with the garlic.", "Cook the prawns and finish with parsley and lemon."]
  },
  {
    id: 106,
    title: "Picnic Deviled Eggs",
    ingredients: ["eggs", "mayonnaise", "mustard", "paprika"],
    steps: ["Boil and halve the eggs.", "Mash the yolks with the rest and fill the whites."]
  },
  {
    id: 107,
    title: "Egg Fried Rice",
    ingredients: ["cooked rice", "egg", "spring onions", "soy sauce", "peas"],
    steps: ["Scramble the egg.", "Fry the rice with the peas and toss with the egg and soy sauce."]
  },
  {
    id: 108,
    title: "Lemon Chicken Skewers",
    ingredients: ["chicken breast", "lemon", "garlic", "oregano", "olive oil"],
    steps: ["Marinate the chicken.", "Thread onto skewers and grill."]
  },
  {
    id: 109,
    title: "Mushroom Risotto",
    ingredients: ["arborio rice", "mushrooms", "parmesan", "white wine", "shallot"],
    steps: ["Toast the rice with the shallot.", "Add the wine, then the stock a ladle at a time."]
  },
  {
    id: 110,
    title: "Smoky Lentil Stew",
    ingredients: ["green lentils", "carrots", "celery", "cumin", "smoked paprika"],
    steps: ["Sweat the vegetables.", "Add the lentils and spices and simmer until tender."]
  },
  {
    id: 111,
    title: "Skillet Shakshuka",
    ingredients: ["eggs", "tomatoes", "red pepper", "onion", "cumin"],
    steps: ["Cook the pepper and onion.", "Add the tomatoes, make wells and poach the eggs."]
  },
  {
    id: 112,
    title: "Honey Oat Loaf",
    ingredients: ["rolled oats", "honey", "bread flour", "yeast", "water"],
    steps: ["Mix and knead.", "Prove, shape and bake."]
  }
]

const writeCatalogue = (
  path: string,
  recipes: readonly FixtureRecipe[],
  metadata: Readonly<Record<string, string>>
) => {
  const database = new DatabaseSync(path)
  try {
    database.exec(v1Schema)
    const insert = database.prepare(
      "INSERT INTO recipes(id,title,ingredients,steps,url,dataset,license,fingerprint) VALUES(?,?,?,?,?,?,?,?)"
    )
    for (const recipe of recipes) {
      insert.run(
        recipe.id,
        recipe.title,
        JSON.stringify(recipe.ingredients),
        JSON.stringify(recipe.steps),
        `https://recipes.example.com/${recipe.id.toString()}`,
        "Invented test recipes",
        "CC0-1.0",
        `fingerprint-${recipe.id.toString()}`
      )
    }
    database.exec("INSERT INTO recipe_fts(recipe_fts) VALUES('rebuild')")
    const meta = database.prepare("INSERT INTO metadata VALUES(?,?)")
    for (const [key, value] of Object.entries(metadata)) meta.run(key, value)
  } finally {
    database.close()
  }
}

const readyMetadata = (recipes: readonly FixtureRecipe[]): Readonly<Record<string, string>> => ({
  schema_version: "1",
  records: recipes.length.toString(),
  dataset: "Invented test recipes",
  license: "CC0-1.0",
  status: "ready"
})

/** A temporary directory for the life of the scope. */
export const temporaryDirectory = Effect.acquireRelease(
  Effect.sync(() => mkdtempSync(join(tmpdir(), "refood-catalogue-"))),
  (directory) =>
    Effect.sync(() => {
      rmSync(directory, { recursive: true, force: true })
    })
)

/**
 * A catalogue file built with v1's schema from `fixtureRecipes`, removed when the scope closes.
 * `metadata` replaces the ready metadata, to build files the adapter must refuse.
 */
export const catalogueFile = (options?: { readonly metadata?: Readonly<Record<string, string>> }) =>
  Effect.gen(function* () {
    const directory = yield* temporaryDirectory
    const path = join(directory, "catalogue.sqlite")
    writeCatalogue(path, fixtureRecipes, options?.metadata ?? readyMetadata(fixtureRecipes))
    return path
  })
