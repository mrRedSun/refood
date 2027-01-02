import { sortPantry, type Locale } from "@refood/domain"
import { Effect, type Layer, Option } from "effect"
import type { Week } from "../../src/api/planApi.ts"
import type { Run } from "../../src/api/Run.tsx"
import type { WebApi } from "../../src/api/WebApi.ts"
import { marta, household } from "../fixtures.ts"
import { fakeApi, runOver } from "../harness.tsx"
import { fakeKitchen } from "../kitchen.ts"
import { demoList, demoMatches, demoMessages, demoPantry, demoThreads, demoWeek } from "./household.ts"
import { demoKitchen } from "./recipes.ts"

/**
 * The fake server behind the demo: the test harness's fake api, answering with the demo Household in
 * `locale`. It writes nothing, so a tap in the demo changes nothing for good.
 */
export const demoApi = (week: Week, locale: Locale): Layer.Layer<WebApi> => {
  const recipes = demoKitchen(locale)
  return fakeApi({
    me: Effect.succeed({ ...marta, locale }),
    currentHousehold: Effect.succeed(Option.some(household)),
    threads: Effect.succeed(demoThreads(week, locale)),
    messages: () => Effect.succeed(demoMessages(week, locale)),
    week: (weekStart) => Effect.succeed(demoWeek(weekStart === week ? week : weekStart, recipes)),
    currentList: Effect.succeed(Option.some(demoList(locale))),
    matchList: () => Effect.succeed(demoMatches()),
    pantry: Effect.succeed(sortPantry(demoPantry(week, locale)))
  })
}

/** The runtime over the demo server, as main.tsx makes the app's. */
export const demoRun = (week: Week, locale: Locale): Run => {
  const recipes = demoKitchen(locale)
  return runOver(
    demoApi(week, locale),
    fakeKitchen({
      recipes: {
        list: () => Effect.succeed(recipes),
        get: (id) => {
          const recipe = recipes.find((record) => record.id === id)
          return recipe === undefined ? Effect.die(`The demo kitchen has no recipe ${id}.`) : Effect.succeed(recipe)
        }
      }
    })
  )
}
