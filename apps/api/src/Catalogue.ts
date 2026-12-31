import { FoodComCatalogueLive } from "@refood/db"
import { CatalogueUnavailable, RecipeCatalogue } from "@refood/domain"
import { Config, Effect, Layer } from "effect"

/** Without a catalogue file: imports go ungrounded, and a tool that asks for it is told so. */
export const CatalogueOff = Layer.succeed(RecipeCatalogue, {
  search: () => Effect.fail(new CatalogueUnavailable({ cause: "not configured" }))
})

/**
 * The Food.com catalogue when `REFOOD_CATALOGUE_PATH` names its file, which must then be readable;
 * otherwise `CatalogueOff`.
 */
export const CatalogueLive = Layer.unwrap(
  Effect.map(Config.String("REFOOD_CATALOGUE_PATH").pipe(Config.withDefault("")), (path) =>
    path === "" ? CatalogueOff : FoodComCatalogueLive
  )
)
