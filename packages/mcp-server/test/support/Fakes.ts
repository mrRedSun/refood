import { ChangeContext, type CheckpointSummary, NotFound, type StoredRecipe } from "@refood/db"
import {
  AgentCheckpointId,
  type AggregateRef,
  AggregateVersion,
  CatalogueUnavailable,
  type CheckpointCart,
  HouseholdId,
  KitchenNoteId,
  MemberId,
  RecipeCatalogue,
  type RecipeContent,
  RecipeId,
  RecipeRevisionId,
  RecipeTranslator,
  Servings,
  SilpoConnectionId,
  SilpoProductId
} from "@refood/domain"
import { ImportJob } from "@refood/importer"
import { type CartChangeResult, SilpoClient, type SilpoSession } from "@refood/silpo"
import { DateTime, Effect, Layer, Option, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { HouseholdData, ImportJobs, McpTools, type Repositories } from "../../src/index.ts"

export const home = { memberId: MemberId.make(randomUUID()), householdId: HouseholdId.make(randomUUID()) }
export const neighbour = { memberId: MemberId.make(randomUUID()), householdId: HouseholdId.make(randomUUID()) }

export const soup: RecipeContent = {
  title: "Борщ",
  locale: "uk",
  servings: Servings.make(4),
  ingredients: [],
  steps: []
}

/** What the fakes record, for tests to assert on. */
export const makeWorld = () => {
  const notes: string[] = []
  const undone: AgentCheckpointId[] = []
  return {
    recipes: new Map<RecipeId, { householdId: HouseholdId; recipe: StoredRecipe }>(),
    checkpoints: new Map<
      AgentCheckpointId,
      { householdId: HouseholdId; closed: boolean; cart: Option.Option<CheckpointCart> }
    >(),
    /** The Recipes each checkpoint created. */
    changes: new Map<AgentCheckpointId, AggregateRef[]>(),
    notes,
    cart: new Map<SilpoProductId, number>(),
    undone
  }
}
export type World = ReturnType<typeof makeWorld>

const unused = () => Effect.die("not used by these tests")

const repositories = (world: World, scope: typeof home): Repositories => {
  const owned = (id: RecipeId) => {
    const found = world.recipes.get(id)
    return found?.householdId === scope.householdId
      ? Effect.succeed(found.recipe)
      : Effect.fail(new NotFound({ kind: "Recipe" }))
  }
  const summary = (id: AgentCheckpointId): Effect.Effect<CheckpointSummary, NotFound> => {
    const found = world.checkpoints.get(id)
    return found?.householdId === scope.householdId
      ? Effect.map(DateTime.now, (createdAt) => ({
          id,
          authorId: scope.memberId,
          state: found.closed ? "Closed" : "Open",
          createdAt,
          changes: world.changes.get(id) ?? [],
          changesCart: Option.isSome(found.cart)
        }))
      : Effect.fail(new NotFound({ kind: "AgentCheckpoint" }))
  }
  return {
    recipes: {
      create: (content) =>
        Effect.map(Effect.all([DateTime.now, ChangeContext]), ([revisedAt, { checkpoint }]) => {
          const recipe: StoredRecipe = {
            id: RecipeId.make(randomUUID()),
            revisionId: RecipeRevisionId.make(randomUUID()),
            revisionNumber: 1,
            version: AggregateVersion.make(0),
            content,
            authorId: scope.memberId,
            revisedAt
          }
          world.recipes.set(recipe.id, { householdId: scope.householdId, recipe })
          if (Option.isSome(checkpoint)) {
            const changes = world.changes.get(checkpoint.value) ?? []
            world.changes.set(checkpoint.value, [...changes, { kind: "Recipe", id: recipe.id }])
          }
          return recipe
        }),
      get: owned,
      revise: (id, _expected, content) =>
        Effect.map(owned(id), (recipe) => {
          const next = { ...recipe, content, revisionNumber: recipe.revisionNumber + 1 }
          world.recipes.set(id, { householdId: scope.householdId, recipe: next })
          return next
        }),
      remove: (id) =>
        Effect.map(owned(id), () => {
          world.recipes.delete(id)
        }),
      history: unused,
      list: () =>
        Effect.sync(() =>
          [...world.recipes.values()].filter((row) => row.householdId === scope.householdId).map((row) => row.recipe)
        ),
      undelete: unused
    },
    checkpoints: {
      open: Effect.sync(() => {
        const id = AgentCheckpointId.make(randomUUID())
        world.checkpoints.set(id, { householdId: scope.householdId, closed: false, cart: Option.none() })
        return id
      }),
      close: (id, cart) =>
        Effect.sync(() => {
          world.checkpoints.set(id, { householdId: scope.householdId, closed: true, cart })
        }),
      state: unused,
      summary,
      recent: () => Effect.succeed([]),
      undo: (id) =>
        Effect.sync(() => {
          world.undone.push(id)
          return {
            undoCheckpointId: AgentCheckpointId.make(randomUUID()),
            cart: world.checkpoints.get(id)?.cart ?? Option.none()
          }
        })
    },
    notes: {
      list: Effect.succeed([]),
      create: (text) =>
        Effect.sync(() => {
          world.notes.push(text)
          return {
            id: KitchenNoteId.make(randomUUID()),
            householdId: scope.householdId,
            text,
            authorId: scope.memberId,
            version: AggregateVersion.make(0)
          }
        }),
      update: unused,
      remove: unused
    },
    plans: {
      forWeek: () => Effect.succeed(Option.none()),
      create: unused,
      remove: unused,
      addSlot: unused,
      updateSlot: unused,
      removeSlot: unused
    },
    lists: { get: unused, forPlan: unused, create: unused, setItems: unused, remove: unused },
    household: Effect.die("not used by these tests")
  }
}

export const connectionId = SilpoConnectionId.make(randomUUID())
export const milk = SilpoProductId.make("milk")

const session = (world: World): SilpoSession => ({
  connectionId,
  searchProducts: () => Effect.succeed([]),
  productDetails: unused,
  readCart: Effect.sync(() => new Map(world.cart)),
  applyCartChanges: (wanted) =>
    Effect.sync((): CartChangeResult => {
      const changed = [...wanted].map(([productId, to]) => ({ productId, from: world.cart.get(productId) ?? 0, to }))
      for (const [productId, to] of wanted) {
        world.cart.set(productId, to)
      }
      return { changed, notApplied: [], verified: true }
    }),
  undoCartChanges: (recorded) =>
    Effect.sync(() => {
      for (const change of recorded) {
        world.cart.set(change.productId, change.from)
      }
      return { restored: recorded, notRestored: [], verified: true }
    })
})

/** An import that never finishes, as a long video would. */
const EndlessImport = Layer.succeed(ImportJob, { run: () => Stream.never })

export const fakeServices = (world: World) =>
  Layer.mergeAll(
    Layer.succeed(HouseholdData, { forScope: (scope) => Effect.sync(() => repositories(world, scope)) }),
    ImportJobs.layerInMemory(10).pipe(Layer.provide(EndlessImport)),
    Layer.succeed(RecipeCatalogue, {
      search: () => Effect.fail(new CatalogueUnavailable({ cause: "test" }))
    }),
    Layer.succeed(RecipeTranslator, { version: "test", translate: (_id, content) => Effect.succeed(content) }),
    Layer.succeed(SilpoClient, {
      startAuthorization: unused,
      completeAuthorization: unused,
      cartConnection: unused,
      withSession: (_actor, use) => Effect.scoped(use(session(world))),
      setShared: unused,
      disconnect: unused,
      reencryptTokens: unused
    })
  )

export const fakeTools = (world: World) => McpTools.layer.pipe(Layer.provide(fakeServices(world)))
