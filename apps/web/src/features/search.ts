import { ImportJobId, Locale, Servings } from "@refood/domain"
import { Option, Schema } from "effect"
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

export interface CookSearch {
  readonly servings?: Servings
  readonly lang?: Locale
}

export const parseCookSearch = (search: Readonly<Record<string, unknown>>): CookSearch => {
  const servings = read(Servings, search["servings"])
  const lang = read(Locale, search["lang"])
  return { ...(servings === undefined ? {} : { servings }), ...(lang === undefined ? {} : { lang }) }
}
