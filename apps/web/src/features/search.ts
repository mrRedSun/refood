import { ImportJobId, Locale, Servings } from "@refood/domain"
import { Option, Schema } from "effect"
import type { Week } from "../api/planApi.ts"
import { parseWeek } from "./plan/model/week.ts"
import { LibraryFilter } from "./recipes/model/library.ts"
import type { LibrarySearch } from "./recipes/views/LibraryScreen.tsx"

const Filters = Schema.Array(LibraryFilter)

export const read = <A>(schema: Schema.Decoder<A>, input: unknown): A | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(schema)(input))

/** The library's state as the URL holds it; anything unreadable is left out. */
export const parseLibrarySearch = (search: Readonly<Record<string, unknown>>): LibrarySearch => {
  const q = read(Schema.String, search["q"])
  const filters = read(Filters, search["filters"])
  const job = read(ImportJobId, search["job"])
  return {
    ...(q === undefined || q === "" ? {} : { q }),
    ...(filters === undefined || filters.length === 0 ? {} : { filters }),
    ...(search["view"] === "trash" ? { view: "trash" as const } : {}),
    ...(job === undefined ? {} : { job })
  }
}

/** What a Recipe's page was opened with from the plan: the meal's servings and the week to go back to. */
export interface RecipeSearch {
  readonly servings?: Servings
  readonly plan?: Week
}

export const parseRecipeSearch = (search: Readonly<Record<string, unknown>>): RecipeSearch => {
  const servings = read(Servings, search["servings"])
  const plan = Option.getOrUndefined(parseWeek(search["plan"]))
  return { ...(servings === undefined ? {} : { servings }), ...(plan === undefined ? {} : { plan }) }
}

export interface CookSearch extends RecipeSearch {
  readonly lang?: Locale
}

export const parseCookSearch = (search: Readonly<Record<string, unknown>>): CookSearch => {
  const lang = read(Locale, search["lang"])
  return { ...parseRecipeSearch(search), ...(lang === undefined ? {} : { lang }) }
}
