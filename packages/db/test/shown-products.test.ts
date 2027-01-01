import { assert, describe, layer } from "@effect/vitest"
import { ChatCardId, HouseholdId, MemberId, SilpoProductId } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { SqlClient } from "effect/sql"
import { HouseholdScope, ShownProductRepository, ShownProductRepositoryLive } from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const home = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a01")
const olia = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a11")
const taras = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a12")

const milk = SilpoProductId.make("milk")
const bread = SilpoProductId.make("bread")
const gone = SilpoProductId.make("gone")

const uuid = (n: number) => `0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3c${String(n).padStart(2, "0")}`

const product = (productId: string, title: string) => ({
  productId,
  title,
  price: 40,
  unit: "400г",
  displayRatio: "400г",
  weighted: false,
  step: 1,
  inStock: true
})

/** One thread of `member` with one card. */
const shown = (n: number, member: MemberId, card: unknown, createdAt: string, deleted = false) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      INSERT INTO chat_threads (id, member_id, household_id, provider_session_id, deleted_at)
      VALUES (${uuid(n)}, ${member}, ${home}, ${uuid(n)}, ${deleted ? createdAt : null})
    `
    yield* sql`
      INSERT INTO chat_cards (id, thread_id, card, created_at)
      VALUES (${uuid(n + 50)}, ${uuid(n)}, ${JSON.stringify(card)}::jsonb, ${createdAt})
    `
  })

describe.skipIf(!hasTestDatabase)("the products a Member's chats have shown", () => {
  layer(TestDatabase)((it) => {
    it.effect("are the Member's own, each as the newest card has it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        yield* sql`INSERT INTO households (id, name) VALUES (${home}, 'Home')`
        for (const [member, name] of [
          [olia, "Оля"],
          [taras, "Тарас"]
        ] as const) {
          yield* sql`
            INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
            VALUES (${member}, ${home}, ${`subject-${member}`}, ${name}, 'uk')
          `
        }
        const products = (...list: readonly unknown[]) => ({ _tag: "Products", products: list })
        yield* shown(1, olia, products(product("milk", "Молоко старе")), "2027-01-01T08:00:00Z")
        yield* shown(2, olia, products(product("milk", "Молоко 900г")), "2027-01-01T09:00:00Z")
        yield* shown(3, olia, { _tag: "KitchenNote", noteId: uuid(90), text: "хліб" }, "2027-01-01T09:00:00Z")
        yield* shown(4, taras, products(product("bread", "Хліб")), "2027-01-01T09:00:00Z")
        yield* shown(5, olia, products(product("gone", "Кефір")), "2027-01-01T09:00:00Z", true)

        const found = yield* Effect.flatMap(ShownProductRepository, (repository) =>
          repository.shownTo(olia, [milk, bread, gone])
        ).pipe(
          Effect.provide(
            ShownProductRepositoryLive.pipe(
              Layer.provide(Layer.succeed(HouseholdScope, { memberId: olia, householdId: home }))
            )
          )
        )

        assert.deepStrictEqual(
          found.map((entry) => [entry.productId, entry.title]),
          [["milk", "Молоко 900г"]]
        )
      })
    )

    it.effect("give a proposal's photo only to a Member who can read its chat", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient
        const other = HouseholdId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a02")
        const iryna = MemberId.make("0193f0a4-6c1e-7a3b-9f2d-4b8e1c0d3a13")
        yield* sql`INSERT INTO households (id, name) VALUES (${other}, 'Other')`
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (${iryna}, ${other}, 'subject-iryna', 'Ірина', 'uk')
        `
        const image = "https://images.silpo.ua/milk.png"
        yield* shown(
          20,
          olia,
          {
            _tag: "Proposal",
            cart: {
              products: [
                { productId: "milk", title: "Молоко", offer: { image } },
                { productId: "bread", title: "Хліб" }
              ]
            }
          },
          "2027-01-01T10:00:00Z"
        )
        const card = ChatCardId.make(uuid(70))
        const asked = (viewer: MemberId, householdId: HouseholdId, productId: SilpoProductId) =>
          Effect.flatMap(ShownProductRepository, (repository) =>
            repository.proposedPhoto(viewer, card, productId)
          ).pipe(
            Effect.provide(
              ShownProductRepositoryLive.pipe(
                Layer.provide(Layer.succeed(HouseholdScope, { memberId: viewer, householdId }))
              )
            ),
            Effect.map(Option.getOrNull)
          )

        assert.strictEqual(yield* asked(olia, home, milk), image)
        assert.isNull(yield* asked(olia, home, bread))
        assert.isNull(yield* asked(taras, home, milk))
        assert.isNull(yield* asked(iryna, other, milk))

        yield* sql`UPDATE chat_threads SET shared_with_household = true WHERE id = ${uuid(20)}`
        assert.strictEqual(yield* asked(taras, home, milk), image)
        assert.isNull(yield* asked(iryna, other, milk))
      })
    )
  })
})
