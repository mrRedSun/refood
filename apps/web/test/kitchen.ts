import { AggregateVersion, ImportJobId, ImportStage, RecipeContent, RecipeId, RecipeRevisionId } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { ChefApi, type ChefApiShape } from "../src/features/cooking/api/ChefApi.ts"
import { RecipeApi, type RecipeApiShape, type RecipeRecord } from "../src/features/recipes/api/RecipeApi.ts"

/** Invented recipes, in the shapes the client port gives the views. */
export const recipeIds = {
  syrnyky: RecipeId.make("1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"),
  borshch: RecipeId.make("2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e"),
  first: RecipeRevisionId.make("3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f"),
  second: RecipeRevisionId.make("4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a"),
  job: ImportJobId.make("5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b")
}

export const content = (json: unknown): RecipeContent => Schema.decodeUnknownSync(RecipeContent)(json)

export const syrnykyContent = content({
  title: "Syrnyky",
  locale: "en",
  servings: 2,
  ingredients: [
    {
      name: "curd cheese",
      amount: { quantity: 400, unit: "g" },
      confidence: null,
      grams: null,
      nutrition: { kcal: 160, proteinG: 18, fatG: 9, carbsG: 3 }
    },
    {
      name: "flour",
      amount: { quantity: 3, unit: "tbsp" },
      confidence: { _tag: "FromFrame", media: "frame", index: 2 },
      grams: 30,
      nutrition: { kcal: 364, proteinG: 10, fatG: 1, carbsG: 76 }
    },
    {
      name: "sugar",
      amount: { quantity: 1, unit: "tbsp" },
      confidence: { _tag: "Estimated", basis: "typical recipe" },
      grams: null,
      nutrition: null
    }
  ],
  steps: [
    { text: "Mix the curd cheese with flour.", timerSeconds: null },
    { text: "Fry for 5 minutes on each side.", timerSeconds: null },
    { text: "Rest before serving.", timerSeconds: 120 }
  ]
})

export const borshchContent = content({
  title: "Борщ",
  locale: "uk",
  servings: 4,
  ingredients: [{ name: "буряк", amount: null, confidence: null, grams: null, nutrition: null }],
  steps: [{ text: "Варити 1 год 20 хв.", timerSeconds: null }]
})

export const syrnyky: RecipeRecord = {
  id: recipeIds.syrnyky,
  revisionId: recipeIds.second,
  version: AggregateVersion.make(2),
  content: syrnykyContent,
  photo: Option.some({
    url: "/media/full",
    thumbnailUrl: "/media/thumb",
    license: "CC-BY",
    author: Option.some("Olena Test"),
    sourceUrl: Option.some("https://commons.example.org/syrnyky")
  })
}

export const borshch: RecipeRecord = {
  id: recipeIds.borshch,
  revisionId: recipeIds.first,
  version: AggregateVersion.make(1),
  content: borshchContent,
  photo: Option.none()
}

export const stage = (tag: "Downloading" | "Completed") => ImportStage.cases[tag].make({})

export interface FakeKitchen {
  readonly recipes?: Partial<RecipeApiShape>
  readonly chef?: Partial<ChefApiShape>
}

const unused = Effect.die("not faked")

/** A fake server holding Syrnyky and Borshch, unless a test says otherwise. */
export const fakeKitchen = ({ recipes = {}, chef = {} }: FakeKitchen = {}): Layer.Layer<RecipeApi | ChefApi> =>
  Layer.merge(
    Layer.succeed(
      RecipeApi,
      RecipeApi.of({
        list: () => Effect.succeed([syrnyky, borshch]),
        listDeleted: Effect.succeed([]),
        get: (id) => Effect.succeed(id === borshch.id ? borshch : syrnyky),
        create: () => unused,
        revise: () => unused,
        remove: () => Effect.void,
        undelete: () => unused,
        history: () => unused,
        restore: () => unused,
        translate: () => unused,
        lookForPhoto: () => Effect.succeed(Option.none()),
        findPhotos: () => unused,
        choosePhoto: () => unused,
        startImport: () => unused,
        supplyServings: () => unused,
        followImport: () => unused,
        cancelImport: () => unused,
        ...recipes
      })
    ),
    Layer.succeed(ChefApi, ChefApi.of({ ask: () => Effect.void, askAboutPrep: () => Effect.void, ...chef }))
  )
