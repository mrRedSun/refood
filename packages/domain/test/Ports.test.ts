import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option } from "effect"
import { HttpApi } from "effect/http-api"
import {
  CatalogueUnavailable,
  RecipeCatalogue,
  RefoodApi,
  SilpoConnectionStore,
  SilpoConnectionId
} from "../src/index.ts"

describe("ports", () => {
  it.effect("can be supplied by a fake layer", () =>
    Effect.gen(function* () {
      const catalogue = yield* RecipeCatalogue
      const error = yield* Effect.flip(catalogue.search("beet soup", 3))
      assert.strictEqual(error._tag, "CatalogueUnavailable")

      const store = yield* SilpoConnectionStore
      const missing = yield* store.get(SilpoConnectionId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d2a55"))
      assert.isTrue(Option.isNone(missing))
    }).pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(RecipeCatalogue, {
            search: () => Effect.fail(new CatalogueUnavailable({ cause: "offline" }))
          }),
          Layer.succeed(SilpoConnectionStore, {
            get: () => Effect.succeed(Option.none()),
            forMember: () => Effect.succeed(Option.none()),
            sharedFor: () => Effect.succeed(Option.none()),
            create: () => Effect.void,
            saveTokens: () => Effect.void,
            setShared: () => Effect.void,
            setStatus: () => Effect.void,
            remove: () => Effect.void
          })
        )
      )
    )
  )
})

describe("RefoodApi", () => {
  it("has a health endpoint, the session, Household, Recipe, MCP access, media, planning and undo endpoints", () => {
    const endpoints: string[] = []
    HttpApi.reflect(RefoodApi, {
      onGroup: () => undefined,
      onEndpoint: ({ endpoint }) => {
        endpoints.push(`${endpoint.method} ${endpoint.path}`)
      }
    })
    assert.deepStrictEqual(endpoints, [
      "GET /health",
      "GET /auth/me",
      "POST /auth/sign-out",
      "POST /households",
      "GET /households/current",
      "POST /households/current/invites",
      "GET /households/current/invites",
      "DELETE /households/current/invites/:id",
      "GET /recipes",
      "POST /recipes",
      "GET /recipes/:id",
      "PUT /recipes/:id",
      "DELETE /recipes/:id",
      "POST /recipes/:id/undelete",
      "GET /recipes/:id/revisions",
      "GET /recipes/:id/diff",
      "GET /recipes/:id/revisions/:revisionId/translations/:locale",
      "DELETE /recipes/:id/revisions/:revisionId/translations/:locale",
      "POST /recipes/:id/restore",
      "GET /recipes/:id/photos",
      "PUT /recipes/:id/photo",
      "PUT /recipes/:id/photo/file",
      "GET /mcp-access/clients",
      "DELETE /mcp-access/clients/:id",
      "GET /mcp-access/tokens",
      "POST /mcp-access/tokens",
      "DELETE /mcp-access/tokens/:id",
      "GET /media/:id",
      "GET /media/:id/thumbnail",
      "GET /api/plans/:weekStart",
      "PUT /api/plans/:weekStart/slots",
      "DELETE /api/plans/:weekStart/slots/:slotId",
      "POST /api/plans/:weekStart/copy",
      "POST /api/shopping-lists/generate",
      "GET /api/shopping-lists/current",
      "POST /api/shopping-lists/:id/items",
      "PATCH /api/shopping-lists/:id/items/:itemId",
      "DELETE /api/shopping-lists/:id/items/:itemId",
      "POST /api/shopping-lists/:id/silpo/match",
      "POST /api/shopping-lists/:id/silpo/sync",
      "POST /api/checkpoints/:id/undo"
    ])
  })
})
