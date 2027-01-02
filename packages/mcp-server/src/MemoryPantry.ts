import { NotFound, type PantryRepository } from "@refood/db"
import {
  AggregateVersion,
  HouseholdId,
  type PantryChange,
  type PantryItem,
  PantryItemChange,
  PantryItemId,
  planPantry,
  sortPantry
} from "@refood/domain"
import { Effect, Option, Result } from "effect"
import { randomUUID } from "node:crypto"

// A Pantry kept in memory, planned by the domain's own rules, for evaluations and tests that have no
// database. It records nothing to undo.

export const memoryPantry = (
  householdId: HouseholdId,
  initial: readonly Omit<PantryItem, "id" | "householdId" | "version" | "homeMade">[]
) => {
  const created = (fields: Omit<PantryItem, "id" | "householdId" | "version">): PantryItem => ({
    ...fields,
    id: PantryItemId.make(randomUUID()),
    householdId,
    version: AggregateVersion.make(0)
  })
  /** Oldest first, as the database reads them. */
  let items: readonly PantryItem[] = initial.map((fields) => created({ ...fields, homeMade: Option.none() }))

  const applyTo = <E>(decide: (current: readonly PantryItem[]) => Result.Result<readonly PantryChange[], E>) =>
    Effect.suspend(() =>
      Effect.fromResult(Result.flatMap(decide(items), (changes) => planPantry(items, changes, "chef")))
    ).pipe(
      Effect.map((writes) => {
        const changed = writes.map((write): PantryItemChange => {
          switch (write._tag) {
            case "Create": {
              const item = created(write.fields)
              items = [...items, item]
              return PantryItemChange.cases.Added.make({ after: item })
            }
            case "Update": {
              const after = {
                ...write.before,
                ...write.fields,
                version: AggregateVersion.make(write.before.version + 1)
              }
              items = items.map((item) => (item.id === after.id ? after : item))
              return PantryItemChange.cases.Changed.make({ before: write.before, after })
            }
            case "Remove":
              items = items.filter((item) => item.id !== write.before.id)
              return PantryItemChange.cases.Removed.make({ before: write.before, shortBy: write.shortBy })
          }
        })
        return { items: sortPantry(items), changed }
      })
    )

  const repository: PantryRepository["Service"] = {
    list: Effect.sync(() => sortPantry(items)),
    get: (id) =>
      Effect.suspend(() => {
        const found = items.find((item) => item.id === id)
        return found === undefined ? Effect.fail(new NotFound({ kind: "PantryItem" })) : Effect.succeed(found)
      }),
    apply: (changes) => applyTo<never>(() => Result.succeed(changes)),
    applyTo
  }

  return { repository, items: () => sortPantry(items) }
}
