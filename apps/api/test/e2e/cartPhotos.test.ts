import { PgClient } from "@effect/sql-pg"
import { assert, describe, layer } from "@effect/vitest"
import { ChatThread } from "@refood/domain"
import { Effect, Redacted } from "effect"
import { SqlClient } from "effect/sql"
import sharp from "sharp"
import { type Browser, json } from "./support/Browser.ts"
import { hasTestDatabase } from "./support/Database.ts"
import { E2e, inHousehold, joining, person } from "./support/World.ts"

const photo = "https://images.silpo.ua/products/tea.png"
const cardId = "0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c77"

const documents = new Map([
  [
    photo,
    {
      address: "93.184.216.34",
      png: await sharp({ create: { width: 40, height: 40, channels: 3, background: "#963" } })
        .png()
        .toBuffer()
    }
  ]
])

/** A waiting proposal in `thread`, as a turn would have stored it. */
const proposed = (thread: ChatThread) =>
  Effect.gen(function* () {
    const { databaseUrl } = yield* E2e
    const card = {
      _tag: "Proposal",
      action: { tool: "silpo_sync_cart", input: { items: [{ productId: "tea", quantity: 1 }] } },
      state: "waiting",
      cart: { products: [{ productId: "tea", title: "Black tea", offer: { image: photo } }] }
    }
    yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql`
        INSERT INTO chat_cards (id, thread_id, card)
        VALUES (${cardId}, ${thread.id}, ${JSON.stringify(card)}::jsonb)
      `
    }).pipe(Effect.provide(PgClient.layer({ url: Redacted.make(databaseUrl), maxConnections: 1 })))
  })

const photoOf = (browser: Browser, productId: string) =>
  browser.request("GET", `/api/chat/cards/${cardId}/products/${productId}/photo`)

describe.skipIf(!hasTestDatabase)("a proposed cart change's photos", () => {
  layer(E2e.layerWith({ documents }), { timeout: "30 seconds", excludeTestServices: true })((it) => {
    it.effect("are served from refood to who can read the chat, and to nobody else", () =>
      Effect.gen(function* () {
        const app = yield* E2e
        const { browser: olena } = yield* inHousehold(person("Olena"), "Kovals")
        const taras = yield* joining(olena, person("Taras"))
        const { browser: stranger } = yield* inHousehold(person("Iryna"), "Shevchenky")
        const thread = yield* Effect.flatMap(olena.request("POST", "/api/chat/threads"), (page) =>
          json(ChatThread, page)
        )
        yield* proposed(thread)

        const served = yield* photoOf(olena, "tea")
        assert.strictEqual(served.status, 200, served.text)
        assert.strictEqual(served.headers.get("content-type"), "image/webp")
        assert.strictEqual(served.headers.get("cross-origin-resource-policy"), "same-origin")
        assert.strictEqual((yield* photoOf(olena, "coffee")).status, 404)
        assert.strictEqual((yield* photoOf(taras, "tea")).status, 404)
        assert.strictEqual((yield* photoOf(stranger, "tea")).status, 404)
        assert.strictEqual((yield* photoOf(app.browser(), "tea")).status, 401)
      })
    )
  })
})
