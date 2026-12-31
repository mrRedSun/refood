import { assert, describe, it } from "@effect/vitest"
import { RecipeCatalogue } from "@refood/domain"
import { ConfigProvider, Effect, Exit, Layer } from "effect"
import { CatalogueLive } from "../src/Catalogue.ts"

const search = (env: Readonly<Record<string, string>>) =>
  Effect.flatMap(RecipeCatalogue, (catalogue) => catalogue.search("borshch", 3)).pipe(
    Effect.provide(CatalogueLive.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))))
  )

describe("the Food.com catalogue", () => {
  it.effect("is off without a file, which its callers can recover from", () =>
    Effect.gen(function* () {
      for (const env of [{}, { REFOOD_CATALOGUE_PATH: "" }]) {
        assert.strictEqual((yield* Effect.flip(search(env)))._tag, "CatalogueUnavailable")
      }
    })
  )

  it.effect("stops the api when its file is not there", () =>
    Effect.gen(function* () {
      const started = yield* Layer.build(CatalogueLive).pipe(
        Effect.scoped,
        Effect.provide(
          ConfigProvider.layer(ConfigProvider.fromEnv({ env: { REFOOD_CATALOGUE_PATH: "/nowhere/f.sqlite" } }))
        ),
        Effect.exit
      )
      assert.isTrue(Exit.isFailure(started))
    })
  )
})
