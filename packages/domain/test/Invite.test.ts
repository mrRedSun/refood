import { assert, describe, it } from "@effect/vitest"
import { DateTime, Duration, Option, Result } from "effect"
import { checkOneTimeToken, defaultInviteLifetime, inviteStatus, type OneTimeTokenState } from "../src/index.ts"

const created = DateTime.makeUnsafe("2026-12-28T10:00:00Z")
const open: OneTimeTokenState = {
  expiresAt: DateTime.addDuration(created, defaultInviteLifetime),
  usedAt: Option.none(),
  revokedAt: Option.none()
}
const later = (hours: number) => DateTime.addDuration(created, Duration.hours(hours))

describe("single-use tokens", () => {
  it("lasts 72 hours by default", () => {
    assert.strictEqual(Duration.toHours(defaultInviteLifetime), 72)
  })

  it("accepts an open token before its expiry", () => {
    assert.isTrue(Result.isSuccess(checkOneTimeToken(open, later(71))))
    assert.strictEqual(inviteStatus(open, later(1)), "Open")
  })

  it("refuses a token at and after its expiry", () => {
    assert.deepStrictEqual(checkOneTimeToken(open, later(72)), Result.fail("Expired"))
    assert.deepStrictEqual(checkOneTimeToken(open, later(500)), Result.fail("Expired"))
  })

  it("refuses a token that was used, even before its expiry", () => {
    const used = { ...open, usedAt: Option.some(later(1)) }
    assert.deepStrictEqual(checkOneTimeToken(used, later(2)), Result.fail("Used"))
    assert.strictEqual(inviteStatus(used, later(100)), "Used")
  })

  it("refuses a revoked token, and says so before saying it expired", () => {
    const revoked = { ...open, revokedAt: Option.some(later(1)) }
    assert.deepStrictEqual(checkOneTimeToken(revoked, later(2)), Result.fail("Revoked"))
    assert.deepStrictEqual(checkOneTimeToken(revoked, later(100)), Result.fail("Revoked"))
  })
})
