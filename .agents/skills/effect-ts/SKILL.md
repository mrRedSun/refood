---
name: effect-ts
description: Effect 4 TypeScript rules for services, layers, typed errors, schemas, scopes, streams and tests. Use before writing, changing or reviewing Effect code, when wrapping an external call or a Promise library, and when an Effect API from memory fails to typecheck.
---

# Effect TypeScript

The repo targets **Effect 4**. Most Effect code in circulation is v3, so confirm an API before using it: read `node_modules/effect/AGENTS.md`, which indexes runnable examples in `node_modules/effect/ai-docs/src/`. Names that changed:

| v3 habit | Effect 4 |
| --- | --- |
| `Effect.Service`, `Context.Tag` | `Context.Service` |
| `Layer.scoped` | `Layer.effect`, which manages the scope itself |
| `Effect.catchAll` | `Effect.catch` |
| `Effect.fork` | `Effect.forkChild`, `Effect.forkScoped` |
| `Schema.decodeUnknown` | `Schema.decodeUnknownEffect` |
| `@effect/platform`, `@effect/ai`, `@effect/sql` | `effect/http`, `effect/http-api`, `effect/process`, `effect/ai`, `effect/sql` |

## The shape of a service

```ts
import { Context, Effect, Layer, Schedule, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"

export class PhotoSearchUnavailable extends Schema.TaggedError<PhotoSearchUnavailable>()(
  "PhotoSearchUnavailable",
  { cause: Schema.Defect() }
) {}

const Photo = Schema.Struct({ url: Schema.String, license: Schema.String })
const SearchResponse = Schema.Struct({ results: Schema.Array(Photo) })

export class PhotoSearch extends Context.Service<PhotoSearch, {
  readonly find: (dish: string) => Effect.Effect<ReadonlyArray<typeof Photo.Type>, PhotoSearchUnavailable>
}>()("@refood/importer/PhotoSearch") {
  static readonly layer = Layer.effect(
    PhotoSearch,
    Effect.gen(function*() {
      const http = (yield* HttpClient.HttpClient).pipe(
        HttpClient.filterStatusOk,
        HttpClient.retryTransient({ schedule: Schedule.exponential("200 millis"), times: 2 })
      )

      const find = Effect.fn("PhotoSearch.find")(
        function*(dish: string) {
          const response = yield* http.get("https://api.openverse.org/v1/images/", {
            urlParams: { q: dish, page_size: 5 }
          })
          const body = yield* HttpClientResponse.schemaBodyJson(SearchResponse)(response)
          return body.results
        },
        Effect.timeout("5 seconds"),
        Effect.mapError((cause) => new PhotoSearchUnavailable({ cause }))
      )

      return PhotoSearch.of({ find })
    })
  )
}
```

- The interface states every failure in its error channel and leaves `R` empty. Dependencies are acquired once, while the layer is built.
- `layer` leaves its dependencies open. Only an app's entry point composes live layers.
- Service ids are `@refood/<package>/<Service>`.
- Write reusable functions with `Effect.fn("Service.method")`, passing combinators as extra arguments.

## Errors

- **Expected failures are tagged errors.** Use `Schema.TaggedError` when the error crosses a process, HTTP or MCP boundary, and `Data.TaggedError` when it stays in memory.
- **Name what the caller can act on** (`SilpoReauthorizationRequired`), and keep the original under `cause`.
- **Handle by tag.** Recover with `Effect.catchTag` or `catchTags`. At an edge (HTTP, MCP, bot, SSE), map every tag by name until the error channel is `never`, so a new error breaks the build there.
- **Defects crash.** `Effect.orDie` is for a broken invariant, with the invariant stated beside it.

## Data

- **Parse at every boundary with `Schema`:** HTTP bodies, environment (`Config`), database JSON, subprocess output, model output, MCP results, Telegram updates, browser storage. Inside, trust the types.
- **Derive types from schemas** with `typeof X.Type`. Ids and units are branded: `Schema.String.pipe(Schema.brand("RecipeId"))`.
- **Alternatives are `Schema.TaggedUnion`,** closed with `Match.valueTags` or an exhaustive `switch` on `_tag`.
- **Narrow with a schema, `Predicate` or `Match`.** `as const` and `satisfies` are the only assertions; `any` and `!` are absent.
- **Secrets are `Redacted`** from `Config` to the call that needs them.

## Resources and time

- **Everything acquired is scoped.** Temporary directories use `FileSystem.makeTempDirectoryScoped`, subprocesses use `ChildProcess` through `ChildProcessSpawner`, and anything else uses `Effect.acquireRelease`. Close the scope with `Effect.scoped` around the smallest unit of work, so interruption cleans up too.
- **A transaction covers database work only.** Finish network and model calls before opening it. A lock that must span a network call is a session advisory lock on its own connection, with a wait timeout, as in Silpo token refresh.
- **Bound every external call:** a timeout, a size limit on what it returns, and an explicit `concurrency` on `Effect.forEach`.
- **Retry idempotent calls only,** on transient failures, with a capped `Schedule`. A cart write or a sent message is attempted once and then reconciled by reading.
- **Take time and randomness from Effect** (`DateTime.now`, `Clock`, `Random`), so tests control them.
- **Fibers have an owner:** `forkScoped`, `FiberMap` or `FiberSet`. Queues are bounded.

## Streams

Progress, model output and SSE are `Stream`s of a tagged union whose last element is a terminal case. Failures the reader should see are elements of that union. Closing the consumer interrupts the producer, so keep the producer's resources inside the stream's scope.

## Running

Programs run at the edge only: `NodeRuntime.runMain` in `apps/api` and `apps/bot`, one `ManagedRuntime` in `apps/web`. Everything else returns an `Effect`, including callbacks handed to Promise libraries, which receive a runner captured at that edge.

## Tests

- **Pure functions** are tested with plain values, and with `it.effect.prop` where a rule holds for all inputs.
- **Services** are tested with `it.effect` from `@effect/vitest`, with dependencies replaced by fake `Layer`s.
- **Timeouts, retries and expiry** are tested with `TestClock`:

```ts
const Unresponsive = Layer.succeed(HttpClient.HttpClient, HttpClient.make(() => Effect.never))

it.effect("gives up when the photo service never answers", () =>
  Effect.gen(function*() {
    const photos = yield* PhotoSearch
    const fiber = yield* Effect.forkChild(Effect.flip(photos.find("borshch")))
    yield* TestClock.adjust("1 minute")
    assert.strictEqual((yield* Fiber.join(fiber))._tag, "PhotoSearchUnavailable")
  }).pipe(Effect.provide(PhotoSearch.layer.pipe(Layer.provide(Unresponsive)))))
```

## Done

- `pnpm check` passes.
- Each new external call has a timeout, a parsed result, and a test for its failure path.
- Each new error tag is handled by name at every edge it reaches.
- Each new acquisition is released on success, failure and interruption.
