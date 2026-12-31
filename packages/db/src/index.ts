/** Kept for the apps' workspace smoke tests until they compose real layers. */
export const packageName = "@refood/db"

export * from "./Database.ts"
export {
  type FoodComCatalogue,
  type FoodComCatalogueOptions,
  FoodComCatalogueLive,
  type FoodComRecipe,
  makeFoodComCatalogue
} from "./FoodComCatalogue.ts"
