import { PantryPlace } from "@refood/domain"
import { Schema } from "effect"
import { read } from "../search.ts"

/** The Pantry's filters as the URL holds them; anything unreadable is left out. */
export interface PantrySearch {
  readonly q?: string
  readonly place?: PantryPlace
}

export const pantrySearch = (search: Readonly<Record<string, unknown>>): PantrySearch => {
  const q = read(Schema.String, search["q"])
  const place = read(PantryPlace, search["place"])
  return { ...(q === undefined || q === "" ? {} : { q }), ...(place === undefined ? {} : { place }) }
}
