import { assert, describe, layer } from "@effect/vitest"
import { ReleaseNoteId } from "@refood/domain"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import { MemberRepository, MemberRepositoryLive } from "../src/index.ts"
import addWhatsNew from "../src/migrations/0014_whats_new.ts"
import { hasTestDatabase, TestDatabase } from "./support/TestDatabase.ts"

const services = MemberRepositoryLive.pipe(Layer.provideMerge(TestDatabase))

const signIn = (subject: string) =>
  Effect.flatMap(MemberRepository, (members) => members.signIn({ subject, displayName: subject, locale: "uk" }))

describe.skipIf(!hasTestDatabase)("what's new marks", () => {
  layer(services)((it) => {
    it.effect("tells a Member from before the mark apart from one who joins after it", () =>
      Effect.gen(function* () {
        const members = yield* MemberRepository
        const sql = yield* SqlClient.SqlClient
        // Back to the table as it was, with somebody in it, and forward again.
        yield* sql`
          ALTER TABLE members
            DROP COLUMN whats_new_seen, DROP COLUMN tell_whats_new, DROP COLUMN predates_whats_new
        `
        yield* sql`
          INSERT INTO members (id, household_id, oidc_subject, display_name, locale)
          VALUES (gen_random_uuid(), NULL, 'earlier', 'Earlier', 'uk')
        `
        yield* addWhatsNew
        const earlier = yield* signIn("earlier")
        const later = yield* signIn("later")

        assert.deepStrictEqual(yield* members.whatsNew(earlier.id), { since: { _tag: "EarlierMember" }, tell: true })
        assert.deepStrictEqual(yield* members.whatsNew(later.id), { since: { _tag: "NewMember" }, tell: true })
      })
    )

    it.effect("changes only what is named, of that Member alone", () =>
      Effect.gen(function* () {
        const members = yield* MemberRepository
        const one = yield* signIn("one")
        const other = yield* signIn("other")
        const id = ReleaseNoteId.make("pantry-tab")

        yield* members.changeWhatsNew(one.id, { seen: id })
        yield* members.changeWhatsNew(one.id, { tell: false })

        assert.deepStrictEqual(yield* members.whatsNew(one.id), { since: { _tag: "Seen", id }, tell: false })
        assert.deepStrictEqual(yield* members.whatsNew(other.id), { since: { _tag: "NewMember" }, tell: true })
      })
    )
  })
})
