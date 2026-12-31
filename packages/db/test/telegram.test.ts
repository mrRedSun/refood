import { assert, describe, layer } from "@effect/vitest"
import { type TelegramAccount, TelegramUserId } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { SecureRandom } from "effect/crypto"
import { TestClock } from "effect/testing"
import { SqlClient } from "effect/sql"
import {
  MemberRepository,
  MemberRepositoryLive,
  TelegramLinkRepository,
  TelegramLinkRepositoryLive
} from "../src/index.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const Repositories = Layer.mergeAll(MemberRepositoryLive, TelegramLinkRepositoryLive).pipe(
  Layer.provideMerge(Layer.merge(TestDatabase, SecureRandom.layerWebCrypto))
)

const member = (subject: string) =>
  Effect.flatMap(MemberRepository, (members) => members.signIn({ subject, displayName: subject, locale: "en" }))

const account = (id: number): TelegramAccount => ({
  userId: TelegramUserId.make(id),
  username: Option.none(),
  displayName: "Invented"
})

describe.skipIf(!hasTestDatabase)("Telegram links on Postgres", () => {
  layer(Repositories)((it) => {
    it.effect("links once, to the account the token was issued to, and stores only a hash", () =>
      Effect.gen(function* () {
        const links = yield* TelegramLinkRepository
        const sql = yield* SqlClient.SqlClient
        const olena = yield* member("olena")
        const petro = yield* member("petro")
        const token = yield* links.issue(account(5_000_000_001))
        const stored = yield* sql<{ token_hash: string }>`SELECT token_hash FROM telegram_link_tokens`
        assert.notInclude(
          stored.map((row) => row.token_hash),
          token
        )
        assert.strictEqual((yield* links.confirm(token, olena.id)).userId, 5_000_000_001)
        const again = yield* Effect.flip(links.confirm(token, petro.id))
        assert.strictEqual(again._tag, "TelegramLinkUnusable")
        const linked = yield* links.memberFor(TelegramUserId.make(5_000_000_001))
        assert.deepStrictEqual(
          Option.map(linked, (found) => found.id),
          Option.some(olena.id)
        )
        assert.isTrue(Option.isNone(yield* links.memberFor(TelegramUserId.make(5_000_000_002))))
        const other = yield* links.issue(account(5_000_000_001))
        assert.strictEqual((yield* Effect.flip(links.confirm(other, petro.id)))._tag, "TelegramAlreadyLinked")
        const foreign = yield* Effect.flip(links.unlink(petro.id, TelegramUserId.make(5_000_000_001)))
        assert.strictEqual(foreign._tag, "TelegramLinkNotFound")
        assert.isTrue(yield* links.unlinkAccount(TelegramUserId.make(5_000_000_001)))
        assert.deepStrictEqual(yield* links.list(olena.id), [])
      })
    )

    it.effect("refuses an expired token and a replaced one", () =>
      Effect.gen(function* () {
        const links = yield* TelegramLinkRepository
        const olena = yield* member("olena")
        const first = yield* links.issue(account(6))
        const second = yield* links.issue(account(6))
        assert.strictEqual((yield* Effect.flip(links.confirm(first, olena.id)))._tag, "TelegramLinkNotFound")
        yield* TestClock.adjust("10 minutes")
        assert.strictEqual((yield* Effect.flip(links.confirm(second, olena.id)))._tag, "TelegramLinkUnusable")
      })
    )
  })
})
