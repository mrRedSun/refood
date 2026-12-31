import { type CatalogueRecipe, CatalogueSourceUrl, CatalogueUnavailable, RecipeCatalogue } from "@refood/domain"
import { Config, Duration, Effect, Exit, Layer, Option, Schema, Semaphore, type Scope } from "effect"
import { Worker } from "node:worker_threads"
import { type SearchRequest, type WorkerData, WorkerMessage } from "./CatalogueProtocol.ts"

// RecipeCatalogue over v1's Food.com SQLite file. The file is read in a worker thread
// (FoodComCatalogueWorker.ts), because `node:sqlite` is synchronous and a broad search over the
// full file takes long enough to stall every other request on the app's thread.

/** v1's builder keeps at most 40 ingredients and 30 steps per recipe; the same bounds hold here. */
const maxIngredients = 40
const maxSteps = 30

/**
 * How long the worker may take to answer one search, unless the caller sets it. Waiting behind
 * another search, or for a replaced worker to start, is not counted.
 */
const defaultTimeout = Duration.seconds(2)

/** How long the worker may take to open the file and check its metadata. */
const startTimeout = Duration.seconds(10)

/** Node 24 runs the worker's TypeScript source with type stripping, as it runs the apps. */
const workerScript = new URL("./FoodComCatalogueWorker.ts", import.meta.url)

/**
 * A catalogue match as this adapter returns it. Its title, ingredients and method come from
 * Food.com, outside the Household, so it is imported content (docs/ARCHITECTURE.md, "Untrusted
 * content in turns"), and `imported` says so: a tool that passes a match into an agent turn marks
 * the turn. The `RecipeCatalogue` port in `packages/domain` does not carry this mark yet, so a
 * caller holding only the port treats every catalogue result as imported content.
 */
export interface FoodComRecipe extends CatalogueRecipe {
  readonly imported: true
}

/** `RecipeCatalogue` with its results typed as imported content. It satisfies the port. */
export interface FoodComCatalogue {
  readonly search: (terms: string, limit: number) => Effect.Effect<readonly FoodComRecipe[], CatalogueUnavailable>
}

/** A row of the worker's search. Amounts are absent from the file, so none can be read. */
const Row = Schema.Struct({
  id: Schema.Int,
  title: Schema.NonEmptyString,
  ingredients: Schema.fromJsonString(Schema.Array(Schema.NonEmptyString)),
  steps: Schema.fromJsonString(Schema.Array(Schema.String)),
  url: Schema.String
})
const decodeRow = Schema.decodeUnknownOption(Row)
const decodeRowId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.Int }))
const decodeMessage = Schema.decodeUnknownOption(WorkerMessage)
const isSourceUrl = Schema.is(CatalogueSourceUrl)

const unavailable = (cause: unknown) => new CatalogueUnavailable({ cause })

/** A row as a match. A `url` that is not a web address is left out rather than failing the row. */
const toRecipe = (row: typeof Row.Type): FoodComRecipe => {
  const recipe: FoodComRecipe = {
    id: row.id,
    title: row.title,
    ingredients: row.ingredients.slice(0, maxIngredients),
    steps: row.steps.slice(0, maxSteps),
    imported: true
  }
  return isSourceUrl(row.url) ? { ...recipe, url: row.url } : recipe
}

/**
 * Parses each row on its own. A row that does not parse is skipped and logged by id, so one corrupt
 * row does not turn off grounding for every search that touches it.
 */
const parseRows = (rows: readonly unknown[]) =>
  Effect.gen(function* () {
    const recipes: FoodComRecipe[] = []
    for (const raw of rows) {
      const row = decodeRow(raw)
      if (Option.isSome(row)) {
        recipes.push(toRecipe(row.value))
        continue
      }
      const id = decodeRowId(raw)
      yield* Effect.logWarning("catalogue row skipped: it does not parse").pipe(
        Effect.annotateLogs(Option.isSome(id) ? { catalogueRecipeId: id.value.id } : {})
      )
    }
    return recipes
  })

/**
 * Waits for the worker's next message that `accept` answers, after calling `send` once the
 * listeners are attached, so an answer cannot arrive unheard. Fails when a message does not parse,
 * or when the worker errs or exits first. Interruption stops the wait, not the worker.
 */
const awaitMessage = <A>(
  worker: Worker,
  accept: (message: WorkerMessage) => Option.Option<Exit.Exit<A, unknown>>,
  send: () => void = () => undefined
) =>
  Effect.callback<A, CatalogueUnavailable>((resume) => {
    function finish(effect: Effect.Effect<A, CatalogueUnavailable>) {
      detach()
      resume(effect)
    }
    function onMessage(raw: unknown) {
      const message = decodeMessage(raw)
      if (Option.isNone(message)) {
        finish(Effect.fail(unavailable("the catalogue worker sent a message that does not parse")))
        return
      }
      const exit = accept(message.value)
      if (Option.isSome(exit)) finish(Effect.mapError(exit.value, unavailable))
    }
    function onError(error: unknown) {
      finish(Effect.fail(unavailable(error)))
    }
    function onExit(code: number) {
      finish(Effect.fail(unavailable(`the catalogue worker exited with code ${code.toString()}`)))
    }
    function detach() {
      worker.off("message", onMessage)
      worker.off("messageerror", onError)
      worker.off("error", onError)
      worker.off("exit", onExit)
    }
    worker.on("message", onMessage)
    worker.on("messageerror", onError)
    worker.on("error", onError)
    worker.on("exit", onExit)
    try {
      send()
    } catch (error) {
      onError(error)
    }
    return Effect.sync(detach)
  })

const terminate = (worker: Worker) => Effect.promise(() => worker.terminate()).pipe(Effect.asVoid)

/**
 * Starts a worker on the file and waits until it has opened it. A worker that does not start is
 * terminated. Its first message comes only after a new thread has loaded its modules, well after
 * the listeners are attached.
 */
const startWorker = (script: URL, path: string) =>
  Effect.gen(function* () {
    const workerData: WorkerData = { path }
    const worker = yield* Effect.try({ try: () => new Worker(script, { workerData }), catch: unavailable })
    yield* awaitMessage<undefined>(worker, (message) => {
      switch (message._tag) {
        case "Ready":
          return Option.some(Exit.succeed(undefined))
        case "Unusable":
          return Option.some(Exit.fail(message.reason))
        case "Rows":
        case "Failed":
          return Option.some(Exit.fail("the catalogue worker answered before it was ready"))
      }
    }).pipe(
      Effect.timeoutOrElse({
        duration: startTimeout,
        orElse: () => Effect.fail(unavailable("the catalogue worker did not start in time"))
      }),
      Effect.onExit((exit) => (Exit.isFailure(exit) ? terminate(worker) : Effect.void))
    )
    return worker
  })

/** Sends one search and waits for its answer. */
const ask = (worker: Worker, request: SearchRequest) =>
  awaitMessage<readonly unknown[]>(
    worker,
    (message) => {
      switch (message._tag) {
        case "Rows":
          return message.id === request.id ? Option.some(Exit.succeed(message.rows)) : Option.none()
        case "Failed":
          return message.id === request.id ? Option.some(Exit.fail(message.reason)) : Option.none()
        case "Ready":
        case "Unusable":
          return Option.some(Exit.fail("the catalogue worker started again during a search"))
      }
    },
    () => {
      worker.postMessage(request)
    }
  )

export interface FoodComCatalogueOptions {
  /** How long the worker may take to answer one search. A search that overruns it fails, and its worker is replaced. */
  readonly timeout?: Duration.Input
  /** The worker script, replaced only by tests. */
  readonly worker?: URL
}

/**
 * The catalogue over the file at `path`, read in one long-lived worker thread that the scope
 * starts and terminates. Fails with `CatalogueUnavailable` when the file is missing, is not a
 * catalogue, or is not ready.
 *
 * Searches run one at a time, as the worker would run them anyway. A search that fails or overruns
 * its timeout terminates the worker, since a synchronous SQLite query cannot be stopped any other
 * way, and the next search starts a new one.
 */
export const makeFoodComCatalogue = (
  path: string,
  options?: FoodComCatalogueOptions
): Effect.Effect<FoodComCatalogue, CatalogueUnavailable, Scope.Scope> =>
  Effect.gen(function* () {
    const script = options?.worker ?? workerScript
    const timeout = options?.timeout ?? defaultTimeout
    const oneAtATime = Semaphore.withPermit(yield* Semaphore.make(1))
    // Changed only while holding the permit; the scope's finalizer terminates whichever is current.
    let current: Option.Option<Worker> = Option.some(yield* startWorker(script, path))
    let lastId = 0
    yield* Effect.addFinalizer(() =>
      Effect.suspend(() => Option.match(current, { onNone: () => Effect.void, onSome: terminate }))
    )

    const running = Effect.suspend(() =>
      Option.match(current, {
        onSome: (worker) => Effect.succeed(worker),
        onNone: () =>
          startWorker(script, path).pipe(
            Effect.tap((worker) =>
              Effect.sync(() => {
                current = Option.some(worker)
              })
            )
          )
      })
    )

    const discard = (worker: Worker) =>
      Effect.suspend(() => {
        current = Option.none()
        return terminate(worker)
      })

    const search = Effect.fn("RecipeCatalogue.search")(function* (terms: string, limit: number) {
      const rows = yield* oneAtATime(
        Effect.gen(function* () {
          const worker = yield* running
          lastId += 1
          return yield* ask(worker, { id: lastId, terms, limit }).pipe(
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () => Effect.fail(unavailable("the catalogue search timed out"))
            }),
            Effect.onExit((exit) => (Exit.isFailure(exit) ? discard(worker) : Effect.void))
          )
        })
      )
      return yield* parseRows(rows)
    })

    return { search }
  })

/**
 * `RecipeCatalogue` over the Food.com file at `REFOOD_CATALOGUE_PATH`, read in a worker thread
 * while the layer lives. Only an app's entry point provides this layer.
 */
export const FoodComCatalogueLive = Layer.effect(
  RecipeCatalogue,
  Effect.gen(function* () {
    const path = yield* Config.String("REFOOD_CATALOGUE_PATH")
    return RecipeCatalogue.of(yield* makeFoodComCatalogue(path))
  })
)
