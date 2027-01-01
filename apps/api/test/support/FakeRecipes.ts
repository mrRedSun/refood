import { NotFound, type RecipeRepository, type StoredRecipe } from "@refood/db"
import {
  AggregateVersion,
  type HouseholdId,
  type MemberId,
  nextVersion,
  type RecipeContent,
  RecipeId,
  type RecipeImage,
  RecipeRevisionId,
  RevisionConflict
} from "@refood/domain"
import { DateTime, Effect, Layer, Option } from "effect"
import { randomUUID } from "node:crypto"
import { RecipeAccess } from "../../src/http/RecipeHandlers.ts"

interface Revision {
  readonly id: RecipeRevisionId
  readonly number: number
  readonly content: RecipeContent
  readonly image: Option.Option<RecipeImage>
  readonly authorId: MemberId
  readonly createdAt: DateTime.Utc
}

interface StoredRow {
  readonly householdId: HouseholdId
  readonly revisions: Revision[]
  version: AggregateVersion
  deleted: boolean
  /** Set by a test to stand for the purge job having cleared a long-deleted Recipe's content. */
  purged?: boolean
}

/** Recipes in memory, with the same rules as the Postgres repository: revisions, versions, tombstones. */
export type FakeRecipeState = Map<RecipeId, StoredRow>

const current = (id: RecipeId, row: StoredRow): StoredRecipe => {
  const revision = row.revisions[row.revisions.length - 1]
  if (revision === undefined) {
    throw new Error("A fake Recipe has no revision")
  }
  return {
    id,
    revisionId: revision.id,
    revisionNumber: revision.number,
    version: row.version,
    content: revision.content,
    image: revision.image,
    authorId: revision.authorId,
    origin: "member",
    revisedAt: revision.createdAt
  }
}

export const fakeRecipeAccess = (state: FakeRecipeState) =>
  Layer.succeed(
    RecipeAccess,
    RecipeAccess.of({
      forScope: (scope) =>
        Effect.sync((): RecipeRepository["Service"] => {
          const find = (id: RecipeId, deleted: boolean) =>
            Option.filter(
              Option.fromNullishOr(state.get(id)),
              (row) => row.householdId === scope.householdId && row.deleted === deleted
            )
          const live = (id: RecipeId) => Effect.fromOption(find(id, false), () => new NotFound({ kind: "Recipe" }))
          const append = (row: StoredRow, content: RecipeContent, image?: Option.Option<RecipeImage>) =>
            Effect.map(DateTime.now, (createdAt) => {
              row.revisions.push({
                id: RecipeRevisionId.make(randomUUID()),
                number: row.revisions.length + 1,
                content,
                image: image ?? row.revisions.at(-1)?.image ?? Option.none(),
                authorId: scope.memberId,
                createdAt
              })
            })
          return {
            create: (content) =>
              Effect.gen(function* () {
                const id = RecipeId.make(randomUUID())
                const row: StoredRow = {
                  householdId: scope.householdId,
                  revisions: [],
                  version: AggregateVersion.make(0),
                  deleted: false
                }
                yield* append(row, content)
                state.set(id, row)
                return current(id, row)
              }),
            get: (id) => Effect.map(live(id), (row) => current(id, row)),
            revise: (id, expected, content, image) =>
              Effect.gen(function* () {
                const row = yield* live(id)
                if (current(id, row).revisionId !== expected) {
                  yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: row.version }))
                }
                yield* append(row, content, image)
                row.version = nextVersion(row.version)
                return current(id, row)
              }),
            remove: (id, expected) =>
              Effect.gen(function* () {
                const row = yield* live(id)
                if (row.version !== expected) {
                  yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: row.version }))
                }
                row.deleted = true
                row.version = nextVersion(row.version)
              }),
            undelete: (id, expected) =>
              Effect.gen(function* () {
                const row = yield* Effect.fromOption(find(id, true), () => new NotFound({ kind: "Recipe" }))
                if (row.version !== expected) {
                  yield* Effect.fail(new RevisionConflict({ kind: "Recipe", current: row.version }))
                }
                if (row.purged === true) {
                  yield* Effect.fail(new NotFound({ kind: "RecipeRevision" }))
                }
                yield* append(row, current(id, row).content)
                row.deleted = false
                row.version = nextVersion(row.version)
                return current(id, row)
              }),
            history: (id) =>
              Effect.map(live(id), (row) =>
                row.revisions.map((revision) => ({
                  id: revision.id,
                  number: revision.number,
                  content: Option.some(revision.content),
                  image: revision.image,
                  createdAt: revision.createdAt,
                  origin: "member" as const
                }))
              ),
            list: ({ query, limit }) =>
              Effect.sync(() =>
                [...state]
                  .filter(([, row]) => row.householdId === scope.householdId && !row.deleted)
                  .map(([id, row]) => current(id, row))
                  .filter((recipe) =>
                    Option.match(query, {
                      onNone: () => true,
                      onSome: (text) => recipe.content.title.toLowerCase().includes(text.toLowerCase())
                    })
                  )
                  .slice(0, limit)
              ),
            listDeleted: ({ limit } = {}) =>
              Effect.sync(() =>
                [...state]
                  .filter(([, row]) => row.householdId === scope.householdId && row.deleted)
                  .map(([id, row]) => current(id, row))
                  .slice(0, limit)
              )
          }
        })
    })
  )
