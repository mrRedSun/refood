import {
  AgentCheckpointId,
  AggregateVersion,
  HomeMade,
  type PantryChange,
  PantryItem,
  type PantryPlace,
  type PantryResult,
  planPantry,
  sortPantry,
  type StapleLevel
} from "@refood/domain"
import { Effect, Option, Result, Schema } from "effect"
import type { PantryWriteError } from "../src/api/pantryApi.ts"

const decode = Schema.decodeUnknownSync(Schema.toType(PantryItem))
const decodeHomeMade = Schema.decodeUnknownSync(Schema.toType(HomeMade))

/** An invented PantryItem: an amount, or a staple's level. */
export const pantryItem = (
  n: number,
  name: string,
  place: PantryPlace,
  stock: { readonly quantity: number; readonly unit: "g" | "ml" | "piece" } | StapleLevel,
  version = 1
): PantryItem =>
  decode({
    id: `${String(n).padStart(8, "0")}-1111-4222-8333-444444444444`,
    householdId: "99999999-1111-4222-8333-444444444444",
    name,
    place,
    stock: typeof stock === "string" ? { _tag: "Staple", level: stock } : { _tag: "Measured", amount: stock },
    homeMade: Option.none(),
    version
  })

/** Food made at home, in grams, with how to use it and until when it keeps. */
export const homeMadeItem = (n: number, name: string, place: PantryPlace, grams: number): PantryItem => ({
  ...pantryItem(n, name, place, { quantity: grams, unit: "g" }),
  homeMade: Option.some(
    decodeHomeMade({
      description: Option.some("A big pot of it."),
      madeOn: Option.some("2027-01-03"),
      bestBefore: Option.some("2027-02-03"),
      howToUse: Option.some("Warm in a pan."),
      recipeId: Option.none(),
      origin: "chef"
    })
  )
})

const checkpointId = Schema.decodeUnknownSync(AgentCheckpointId)("88888888-1111-4222-8333-444444444444")

/**
 * A Pantry behind the api's two calls, changed by the planner the server uses, so that what the fake
 * answers is what the api would: new versions, refusals and all.
 */
export const fakePantry = (initial: readonly PantryItem[]) => {
  let items = initial
  let created = 100
  const sent: (readonly PantryChange[])[] = []
  const change = (changes: readonly PantryChange[]): Effect.Effect<PantryResult, PantryWriteError> =>
    Effect.suspend(() => {
      sent.push(changes)
      const planned = planPantry(items, changes)
      if (Result.isFailure(planned)) return Effect.fail(planned.failure)
      const changed = planned.success.map((write): PantryResult["changed"][number] => {
        if (write._tag === "Create") {
          created += 1
          const after = { ...pantryItem(created, "new", "pantry", "onHand"), ...write.fields }
          items = [...items, after]
          return { _tag: "Added", after }
        }
        const { before } = write
        if (write._tag === "Remove") {
          items = items.filter((item) => item.id !== before.id)
          return { _tag: "Removed", before, shortBy: write.shortBy }
        }
        const after = { ...before, ...write.fields, version: AggregateVersion.make(before.version + 1) }
        items = items.map((item) => (item.id === before.id ? after : item))
        return { _tag: "Changed", before, after }
      })
      return Effect.succeed({ checkpointId, items: sortPantry(items), changed })
    })
  return {
    api: { pantry: Effect.sync(() => sortPantry(items)), changePantry: change },
    /** Every list of changes the app sent. */
    sent,
    items: () => items,
    /** A change made by somebody else. */
    elsewhere: (changes: readonly PantryChange[]) => Effect.runSync(change(changes))
  }
}
