import { assert, describe, it } from "@effect/vitest"
import { type Dish, fittingPhotos, PhotoSourceAnswers, PhotoSourcePauses } from "@refood/domain"
import { Effect, Layer, Option, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { readFileSync } from "node:fs"
import { GuardedFetch, PhotoSearch, PhotoSearchSettings } from "../src/index.ts"

// What Wikipedia's article search and Commons' records answered for 20 common dishes, recorded once,
// with the authors replaced by an invented one. A search that is not recorded finds nothing, and so
// does Commons' file search, so each photo here is one the article search led to. The expected files
// were looked at one by one: each shows its dish.

const Recorded = Schema.Struct({
  searches: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
  records: Schema.Array(Schema.Struct({ title: Schema.String, imageinfo: Schema.Unknown }))
})
const recorded = Schema.decodeUnknownSync(Schema.fromJsonString(Recorded))(
  readFileSync(new URL("./support/dishPhotos.json", import.meta.url), "utf8")
)

const answer = (url: URL): unknown => {
  const titles = url.searchParams.get("titles")
  if (titles !== null) {
    const asked = new Set(titles.split("|"))
    return { query: { pages: recorded.records.filter((record) => asked.has(record.title)) } }
  }
  if (!url.hostname.endsWith(".wikipedia.org")) {
    return url.hostname === "api.openverse.org" ? { results: [] } : {}
  }
  const language = url.hostname.slice(0, 2)
  return { query: { pages: recorded.searches[`${language}:${url.searchParams.get("gsrsearch") ?? ""}`] ?? [] } }
}

const Sources = PhotoSearch.layer.pipe(
  Layer.provide([
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.succeed(HttpClientResponse.fromWeb(request, new Response(JSON.stringify(answer(url)))))
      )
    ),
    Layer.succeed(GuardedFetch, GuardedFetch.of({ get: () => Effect.die("no image is downloaded here") })),
    Layer.succeed(PhotoSourcePauses, { read: Effect.sync(() => new Map<string, number>()), keep: () => Effect.void }),
    Layer.succeed(PhotoSourceAnswers, { read: () => Effect.succeedNone, keep: () => Effect.void }),
    Layer.succeed(PhotoSearchSettings, {
      userAgent: "test",
      theMealDbKey: Option.none(),
      openverse: Option.none(),
      pixabayKey: Option.none()
    })
  ])
)

const friedRice = "Koh Mak, Thailand, Fried rice with seafood, Thai fried rice.jpg"
const thaiRice = "Khao phat nam phrik long ruea.jpg"

/** English name, Ukrainian name, and the photo each language of the chat gets. */
const dishes: readonly (readonly [en: string, uk: string, english: string | null, ukrainian: string | null])[] = [
  ["egg fried rice", "смажений рис з яйцем", friedRice, thaiRice],
  ["borscht with beef", "борщ з яловичиною", "Borscht served.jpg", "Borscht served.jpg"],
  ["syrniki", "сирники", "Syrniki6.jpg", "Syrniki6.jpg"],
  ["braised hake with vegetables", "тушкований хек з овочами", null, null],
  ["tuna tomato olive penne pasta", "паста з тунцем", null, null],
  ["fried rice", "смажений рис", friedRice, thaiRice],
  ["chicken soup", "курячий суп", "Chicken Noodle Soup.jpg", "Qi Guoji.jpg"],
  ["varenyky with potatoes", "вареники з картоплею", "Varenyky with Potatoes - 2026 -03.jpg", "Wareniki.JPG"],
  ["holubtsi", "голубці", "Golubzi5.jpg", "Golubzi5.jpg"],
  ["deruny", "деруни", null, null],
  ["olivier salad", "салат олів'є", "Салат Оливье 03.jpg", "Russischer Oliviersalat.JPG"],
  ["greek salad", "грецький салат", "Greece Food Horiatiki.JPG", "Greece Food Horiatiki.JPG"],
  ["caesar salad", "салат цезар", "Caesar salad (2).jpg", "Caesar salad (2).jpg"],
  ["spaghetti carbonara", "спагеті карбонара", "Espaguetis carbonara.jpg", "Espaguetis carbonara.jpg"],
  ["pancakes", "млинці", "Foodiesfeed.com pouring-honey-on-pancakes-with-walnuts.jpg", "Blini Tanya.jpg"],
  ["mashed potatoes", "картопляне пюре", "Sous vide mashed potatoes.jpg", "MashedPotatoes.jpg"],
  ["omelette", "омлет", "FoodOmelete.jpg", "FoodOmelete.jpg"],
  ["shakshuka", "шакшука", "Шакшука у Борисполі.jpg", "Шакшука у Борисполі.jpg"],
  ["chicken kyiv", "котлета по-київськи", null, null],
  ["green borscht", "зелений борщ", null, null]
]

const photoOf = (dish: Dish) =>
  Effect.gen(function* () {
    const { candidates } = yield* (yield* PhotoSearch).find(dish, "picker")
    return fittingPhotos(dish, candidates)[0]?.title ?? null
  })

describe("the photos of 20 common dishes", () => {
  it.effect("are fitting for most, and wrong for none", () =>
    Effect.gen(function* () {
      const found: (readonly [string, string, string | null, string | null])[] = []
      for (const [en, uk] of dishes) {
        found.push([en, uk, yield* photoOf({ title: en, en, uk }), yield* photoOf({ title: uk, en, uk })])
      }
      assert.deepStrictEqual(found, dishes)
      for (const column of [2, 3] as const) {
        assert.isAtLeast(found.filter((dish) => dish[column] !== null).length, 15)
      }
    }).pipe(Effect.provide(Sources))
  )
})
