import { assert, describe, it } from "@effect/vitest"
import { causeOfStatus, outageText, ServiceCause, ServiceName } from "../src/index.ts"

const causes = [
  ServiceCause.cases.Silent.make({}),
  ServiceCause.cases.Broken.make({}),
  ServiceCause.cases.Unclear.make({}),
  ServiceCause.cases.Busy.make({}),
  ServiceCause.cases.Refused.make({}),
  ServiceCause.cases.Blocked.make({}),
  ServiceCause.cases.Internal.make({}),
  ServiceCause.cases.NeedsMember.make({})
]

describe("what a Member reads about a failure", () => {
  it("says a service is not answering only when it did not, and to try again only where that helps", () => {
    for (const service of ServiceName.literals) {
      for (const cause of causes) {
        const en = outageText(service, cause, "en")
        const uk = outageText(service, cause, "uk")
        const label = `${service} ${cause._tag}`
        assert.strictEqual(/(isn't|aren't) answering/u.test(en), cause._tag === "Silent", label)
        assert.strictEqual(uk.includes("не відповідає"), cause._tag === "Silent", label)
        const helps = cause._tag !== "Refused" && cause._tag !== "Blocked" && cause._tag !== "NeedsMember"
        assert.strictEqual(en.includes("Try again"), helps, label)
        assert.strictEqual(uk.includes("Спробуйте"), helps, label)
      }
    }
  })

  it("reads a request the server stopped waiting for as no answer", () => {
    assert.strictEqual(causeOfStatus(408)._tag, "Silent")
    assert.strictEqual(causeOfStatus(404)._tag, "Refused")
  })

  it("tells the wait when the service gave one", () => {
    const busy = ServiceCause.cases.Busy.make({ retryAfterSeconds: 90 })
    assert.include(outageText("silpo", busy, "en"), "in 2 min")
    assert.include(outageText("silpo", busy, "uk"), "за 2 хв")
  })
})
