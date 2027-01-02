import {
  ChangeContext,
  SuggestionStore,
  type CheckpointSummary,
  ImportJobStore,
  NotFound,
  type StoredImportJob,
  type StoredRecipe
} from "@refood/db"
import {
  AgentCheckpointId,
  type AggregateRef,
  AggregateVersion,
  CatalogueUnavailable,
  ChatPhotoFiles,
  type CheckpointCart,
  HouseholdId,
  type ImportJobId,
  type ImportSource,
  ImportStage,
  KitchenNoteId,
  KnownFoods,
  referenceFoods,
  type MealSlot,
  MealSlotId,
  MemberId,
  mixedOrigin,
  RecipeCatalogue,
  type RecipeContent,
  RecipeId,
  RecipeRevisionId,
  RecipeTranslator,
  Servings,
  everyone,
  SilpoConnectionId,
  SilpoProductId,
  type WeeklyPlan,
  WeeklyPlanId,
  uncooked
} from "@refood/domain"
import { ImportJob } from "@refood/importer"
import { type CartChangeResult, SilpoClient, type SilpoSession } from "@refood/silpo"
import { DateTime, Effect, FileSystem, Layer, Option, Stream } from "effect"
import { randomUUID } from "node:crypto"
import { HouseholdData, ImportJobs, memoryPantry, McpTools, RecipePhotos, type Repositories } from "../../src/index.ts"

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
  const members: MemberId[] = []
  const undone: AgentCheckpointId[] = []
  const imports: ImportSource[] = []
  return {
    imports,
    plans: new Map<WeeklyPlanId, WeeklyPlan>(),
    slots: new Map<MealSlotId, MealSlot>(),
    recipes: new Map<RecipeId, { householdId: HouseholdId; recipe: StoredRecipe }>(),
    checkpoints: new Map<
      AgentCheckpointId,
      { householdId: HouseholdId; closed: boolean; cart: Option.Option<CheckpointCart> }
    >(),
    /** The Recipes each checkpoint created. */
    changes: new Map<AgentCheckpointId, AggregateRef[]>(),
    notes,
    pantries: new Map<HouseholdId, ReturnType<typeof memoryPantry>>(),
    cart: new Map<SilpoProductId, number>(),
    undone,
    /** The Household's Members beside the caller. */
    members
  }
}
export type World = ReturnType<typeof makeWorld>

const unused = () => Effect.die("not used by these tests")

/** One in-memory Pantry for each Household. */
const pantryOf = (world: World, householdId: HouseholdId) => {
  const found = world.pantries.get(householdId)
  if (found !== undefined) {
    return found
  }
  const created = memoryPantry(householdId, [])
  world.pantries.set(householdId, created)
  return created
}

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
    pantry: pantryOf(world, scope.householdId).repository,
    recipes: {
      create: (content) =>
        Effect.map(Effect.all([DateTime.now, ChangeContext]), ([revisedAt, { checkpoint, origin }]) => {
          const recipe: StoredRecipe = {
            id: RecipeId.make(randomUUID()),
            revisionId: RecipeRevisionId.make(randomUUID()),
            revisionNumber: 1,
            version: AggregateVersion.make(0),
            content,
            image: Option.none(),
            authorId: scope.memberId,
            revisedAt,
            origin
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
        Effect.map(Effect.all([owned(id), ChangeContext]), ([recipe, { origin }]) => {
          const next = {
            ...recipe,
            content,
            revisionNumber: recipe.revisionNumber + 1,
            origin: mixedOrigin(recipe.origin, origin)
          }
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
      listDeleted: unused,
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
      standings: () => Effect.succeed(new Map()),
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
      dated: Effect.succeed([]),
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
      forWeek: (weekStart) =>
        Effect.sync(() =>
          Option.map(
            Option.fromNullishOr(
              [...world.plans.values()].find(
                (plan) => plan.householdId === scope.householdId && plan.weekStart === weekStart
              )
            ),
            (plan) => ({ plan, slots: [...world.slots.values()].filter((slot) => slot.weeklyPlanId === plan.id) })
          )
        ),
      create: (weekStart) =>
        Effect.sync(() => {
          const plan: WeeklyPlan = {
            id: WeeklyPlanId.make(randomUUID()),
            householdId: scope.householdId,
            weekStart,
            version: AggregateVersion.make(0)
          }
          world.plans.set(plan.id, plan)
          return plan
        }),
      remove: unused,
      addSlot: (weeklyPlanId, input) =>
        Effect.sync(() => {
          const slot: MealSlot = {
            ...input,
            id: MealSlotId.make(randomUUID()),
            weeklyPlanId,
            servings: Servings.make(input.servings),
            eatenBy: input.eatenBy ?? everyone,
            state: uncooked,
            eaten: false,
            reserved: [],
            version: AggregateVersion.make(0)
          }
          world.slots.set(slot.id, slot)
          return slot
        }),
      updateSlot: (id, _expected, input) =>
        Effect.suspend(() => {
          const found = world.slots.get(id)
          if (found === undefined) {
            return Effect.fail(new NotFound({ kind: "MealSlot" }))
          }
          const slot: MealSlot = {
            ...found,
            ...input,
            servings: Servings.make(input.servings),
            eatenBy: input.eatenBy ?? found.eatenBy
          }
          world.slots.set(id, slot)
          return Effect.succeed(slot)
        }),
      removeSlot: unused,
      setProgress: unused,
      holds: Effect.succeed([])
    },
    preps: {
      create: unused,
      get: unused,
      active: Effect.succeed([]),
      find: unused,
      change: unused,
      progress: unused,
      finish: unused,
      end: unused,
      resume: unused,
      startOver: unused,
      remove: unused
    },
    lists: {
      get: unused,
      forPlan: () => Effect.succeedNone,
      latest: Effect.die("not used by these tests"),
      create: unused,
      setItems: unused,
      remove: unused
    },
    products: { shownTo: () => Effect.succeed([]), proposedPhoto: () => Effect.succeedNone },
    household: Effect.sync(() => ({
      household: { id: scope.householdId, name: "Home", version: AggregateVersion.make(0) },
      members: [scope.memberId, ...world.members].map((id) => ({
        id,
        householdId: scope.householdId,
        displayName: "Member",
        locale: "uk" as const,
        theme: "light" as const,
        food: { allergies: [], dislikes: [] },
        dailyKcalTarget: Option.none()
      }))
    }))
  }
}

export const connectionId = SilpoConnectionId.make(randomUUID())
export const milk = SilpoProductId.make("milk")

const session = (world: World): SilpoSession => ({
  connectionId,
  searchProducts: () => Effect.succeed({ found: [], slotPassed: false }),
  searchProductsBatch: (queries) => Effect.succeed({ found: queries.map(() => []), slotPassed: false }),
  productDetails: unused,
  readCart: Effect.sync(() => new Map(world.cart)),
  readCartLines: Effect.sync(() => Array.from(world.cart, ([productId, quantity]) => ({ productId, quantity }))),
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

/** ImportJobs kept in memory, with the rules `ImportJobStoreLive` has. */
export const fakeImportStore = (rows: Map<ImportJobId, StoredImportJob> = new Map()) => {
  const running = ({ stage }: StoredImportJob) =>
    stage._tag !== "Completed" && stage._tag !== "NeedsInput" && stage._tag !== "Failed"
  const owned = (householdId: HouseholdId, id: ImportJobId) =>
    Option.filter(Option.fromNullishOr(rows.get(id)), (row) => row.householdId === householdId)
  const botJobs = new Set<ImportJobId>()
  return Layer.succeed(ImportJobStore, {
    create: ({ runner, ...job }) =>
      Effect.map(DateTime.now, (createdAt) => {
        if (runner === "bot") {
          botJobs.add(job.id)
        }
        rows.set(job.id, {
          ...job,
          stage: ImportStage.cases.Validating.make({}),
          recipeId: Option.none(),
          draft: Option.none(),
          createdAt
        })
      }),
    record: (householdId, id, stage, draft) =>
      Effect.sync(() => {
        const row = Option.getOrUndefined(owned(householdId, id))
        if (row !== undefined && running(row)) {
          rows.set(id, { ...row, stage, draft })
        }
      }),
    complete: (householdId, id, create) =>
      Effect.gen(function* () {
        const row = Option.getOrUndefined(owned(householdId, id))
        if (row === undefined || row.stage._tag === "Completed" || row.stage._tag === "Failed") {
          return false
        }
        const recipeId = Option.some(yield* create)
        rows.set(id, { ...row, stage: ImportStage.cases.Completed.make({}), recipeId, draft: Option.none() })
        return true
      }),
    get: (householdId, id) => Effect.sync(() => owned(householdId, id)),
    failUnfinished: (runner) =>
      Effect.sync(() => {
        const left = [...rows.values()].filter((row) => running(row) && botJobs.has(row.id) === (runner === "bot"))
        for (const row of left) {
          rows.set(row.id, { ...row, stage: ImportStage.cases.Failed.make({ reason: "cancelled" }) })
        }
        return left.length
      })
  })
}

export const fakeHouseholdData = (world: World) =>
  Layer.succeed(HouseholdData, { forScope: (scope) => Effect.sync(() => repositories(world, scope)) })

/** An import that records what it was asked for and never finishes, as a long video would. */
const endlessImport = (world: World) =>
  Layer.succeed(ImportJob, {
    run: (source) => {
      world.imports.push(source)
      return Stream.never
    }
  })

export const fakeFoods = Layer.succeed(KnownFoods, { forLines: () => Effect.succeed(referenceFoods) })

export const fakeServices = (world: World, cartSession: Partial<SilpoSession> = {}) =>
  Layer.mergeAll(
    fakeHouseholdData(world),
    fakeFoods,
    Layer.succeed(RecipePhotos, { search: unused, keep: unused }),
    Layer.succeed(ChatPhotoFiles, { read: () => Effect.succeed(Option.none()) }),
    Layer.succeed(SuggestionStore, { save: unused, attachPhotos: () => Effect.void }),
    ImportJobs.layerWith("api", { bytes: 100_000_000, directory: Option.none() }).pipe(
      Layer.provide([endlessImport(world), fakeImportStore(), fakeHouseholdData(world), FileSystem.layerNoop({})])
    ),
    Layer.succeed(RecipeCatalogue, {
      search: () => Effect.fail(new CatalogueUnavailable({ cause: "test" }))
    }),
    Layer.succeed(RecipeTranslator, { version: "test", translate: (request) => Effect.succeed(request.text) }),
    Layer.succeed(SilpoClient, {
      startAuthorization: unused,
      completeAuthorization: unused,
      cartConnection: unused,
      withSession: (_actor, use) => Effect.scoped(use({ ...session(world), ...cartSession })),
      setShared: unused,
      disconnect: unused,
      reencryptTokens: unused
    })
  )

export const fakeTools = (world: World, cartSession: Partial<SilpoSession> = {}) =>
  McpTools.layer.pipe(Layer.provide(fakeServices(world, cartSession)))
