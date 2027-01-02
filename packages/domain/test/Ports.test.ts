import { assert, describe, it } from "@effect/vitest"
import { Effect, Layer, Option, Schema } from "effect"
import { HttpApi } from "effect/http-api"
import {
  CatalogueRecipe,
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

describe("CatalogueRecipe", () => {
  const recipe = { id: 7, title: "Beet Soup", ingredients: ["beets", "onion"], steps: ["Simmer."] }
  const decode = Schema.decodeUnknownOption(CatalogueRecipe)

  it("may carry the web address of its source page", () => {
    const cited = { ...recipe, url: "https://recipes.example.com/beet-soup-7" }
    assert.deepStrictEqual(decode(cited), Option.some(cited))
    assert.deepStrictEqual(decode(recipe), Option.some(recipe))
  })

  it("refuses a source that is not an http(s) address", () => {
    for (const url of ["javascript:alert(1)", "ftp://recipes.example.com/7", "https://", "https:// spaced", ""]) {
      assert.isTrue(Option.isNone(decode({ ...recipe, url })), url)
    }
    assert.isTrue(Option.isNone(decode({ ...recipe, url: `https://recipes.example.com/${"a".repeat(2048)}` })))
  })
})

describe("RefoodApi", () => {
  it("has a health endpoint, the session, Household, MCP access, Recipe, media, profile picture, planning, MealPrep, Pantry, KitchenNotes, undo, chat, import, Silpo, Telegram link, chef model and notification endpoints", () => {
    const endpoints: string[] = []
    HttpApi.reflect(RefoodApi, {
      onGroup: () => undefined,
      onEndpoint: ({ endpoint }) => {
        endpoints.push(`${endpoint.method} ${endpoint.path}`)
      }
    })
    assert.deepStrictEqual(endpoints, [
      "GET /health",
      "GET /api/auth/me",
      "POST /api/auth/sign-out",
      "POST /api/households",
      "GET /api/households/current",
      "POST /api/households/current/invites",
      "GET /api/households/current/invites",
      "DELETE /api/households/current/invites/:id",
      "DELETE /api/households/current/members/:memberId",
      "GET /api/mcp-access/clients",
      "DELETE /api/mcp-access/clients/:id",
      "GET /api/mcp-access/tokens",
      "POST /api/mcp-access/tokens",
      "DELETE /api/mcp-access/tokens/:id",
      "GET /api/recipes",
      "GET /api/recipes/deleted",
      "POST /api/recipes",
      "GET /api/recipes/:id",
      "PUT /api/recipes/:id",
      "DELETE /api/recipes/:id",
      "POST /api/recipes/:id/undelete",
      "GET /api/recipes/:id/revisions",
      "GET /api/recipes/:id/diff",
      "GET /api/recipes/:id/revisions/:revisionId/translations/:locale",
      "DELETE /api/recipes/:id/revisions/:revisionId/translations/:locale",
      "POST /api/recipes/:id/restore",
      "GET /api/recipes/:id/photos",
      "POST /api/recipes/:id/photo/look",
      "GET /api/recipes/photos/preview",
      "PUT /api/recipes/:id/photo",
      "PUT /api/recipes/:id/photo/file",
      "GET /api/plans/:weekStart",
      "PUT /api/plans/:weekStart/slots",
      "POST /api/plans/:weekStart/slots/:slotId/progress",
      "DELETE /api/plans/:weekStart/slots/:slotId",
      "POST /api/plans/:weekStart/copy",
      "POST /api/shopping-lists/generate",
      "GET /api/shopping-lists/current",
      "POST /api/shopping-lists/:id/items",
      "PATCH /api/shopping-lists/:id/items/:itemId",
      "DELETE /api/shopping-lists/:id/items/:itemId",
      "POST /api/shopping-lists/:id/pantry",
      "POST /api/shopping-lists/:id/silpo/match",
      "POST /api/shopping-lists/:id/silpo/sync",
      "GET /api/meal-preps",
      "GET /api/meal-preps/:id",
      "POST /api/meal-preps/:id/progress",
      "POST /api/meal-preps/:id/finish",
      "POST /api/meal-preps/:id/day",
      "POST /api/meal-preps/:id/end",
      "POST /api/meal-preps/:id/continue",
      "POST /api/meal-preps/:id/start-over",
      "GET /api/pantry",
      "POST /api/pantry/changes",
      "POST /api/pantry/tell",
      "GET /api/kitchen-notes",
      "POST /api/kitchen-notes",
      "PATCH /api/kitchen-notes/:id",
      "DELETE /api/kitchen-notes/:id",
      "POST /api/checkpoints/:id/undo",
      "GET /api/chat/threads",
      "POST /api/chat/threads",
      "GET /api/chat/threads/:id/messages",
      "PUT /api/chat/threads/:id/sharing",
      "DELETE /api/chat/threads/:id",
      "POST /api/chat/photos",
      "POST /api/chat/threads/:id/turns",
      "GET /api/chat/threads/:id/turn",
      "POST /api/chat/threads/:id/turn/stop",
      "POST /api/chat/actions",
      "POST /api/chat/cards/:cardId/save",
      "POST /api/chat/cards/:cardId/pantry",
      "POST /api/chat/cards/:cardId/week",
      "GET /api/chat/cards/:cardId/products/:productId/photo",
      "POST /api/chat/chef",
      "POST /api/chat/chef/meal-prep",
      "POST /api/imports",
      "POST /api/imports/photo",
      "GET /api/imports/:id",
      "GET /api/imports/:id/events",
      "PUT /api/imports/:id/servings",
      "POST /api/imports/:id/cancel",
      "GET /api/silpo/status",
      "POST /api/silpo/connect",
      "PUT /api/silpo/sharing",
      "DELETE /api/silpo/connection",
      "GET /media/:id",
      "GET /media/:id/thumbnail",
      "GET /media/chat/:id",
      "GET /media/chat/:id/thumbnail",
      "GET /media/avatars/:id",
      "GET /api/avatars",
      "PUT /api/avatar",
      "DELETE /api/avatar",
      "GET /api/telegram/links",
      "DELETE /api/telegram/links/:userId",
      "GET /api/whats-new",
      "PATCH /api/whats-new",
      "GET /api/foods/estimates",
      "GET /api/foods/corrections",
      "PUT /api/foods/corrections",
      "POST /api/foods/corrections/reset",
      "GET /api/chef-model",
      "PUT /api/chef-model",
      "DELETE /api/chef-model",
      "GET /api/push",
      "PUT /api/push/subscription",
      "DELETE /api/push/subscription",
      "POST /api/push/answer-seen",
      "PUT /api/push/timers",
      "POST /api/push/timer-rang"
    ])
  })
})
