import { assert, describe, it } from "@effect/vitest"
import { ImportFailure, importOutageOf, importOutageTexts, outageText, ServiceCause } from "../src/index.ts"

describe("the import failures of outside services", () => {
  it("are all values an ImportJob can be saved with", () => {
    const saved: readonly string[] = ImportFailure.literals
    assert.isEmpty(Object.keys(importOutageTexts("en")).filter((failure) => !saved.includes(failure)))
  })

  it("keeps every value saved before, so that old jobs still decode", () => {
    const before = [
      "unsupportedSource",
      "sourceUnavailable",
      "tooLarge",
      "tooLong",
      "noRecipeFound",
      "modelUnavailable",
      "timedOut",
      "cancelled"
    ]
    assert.includeMembers([...ImportFailure.literals], before)
  })

  it("tells a Member what to do instead when a site does not let refood read it", () => {
    for (const service of ["recipeSite", "videoSite"] as const) {
      const blocked = ServiceCause.cases.Blocked.make({})
      assert.include(outageText(service, blocked, "en"), "paste the recipe's text or add a photo of it")
      assert.include(outageText(service, blocked, "uk"), "вставте текст рецепта або додайте його фото")
      assert.notInclude(outageText(service, blocked, "en"), "Try again")
    }
  })

  it("names an outside service only where one is behind the failure", () => {
    assert.strictEqual(importOutageOf("siteBusy")?.service, "recipeSite")
    assert.isUndefined(importOutageOf("internal"))
    assert.isUndefined(importOutageOf("tooLarge"))
  })
})
