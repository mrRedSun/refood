// @vitest-environment happy-dom
import type { SignedInMember } from "@refood/domain"
import { render } from "@testing-library/react"
import { Option } from "effect"
import { describe, expect, it, vi } from "vitest"
import { KeptProvider, useKept, type Kept } from "../src/app/transitions/kept.tsx"
import { marta } from "./fixtures.ts"
import { setupViewTests } from "./setup.ts"

const session = vi.hoisted((): { member: SignedInMember | undefined } => ({ member: undefined }))
vi.mock("../src/session/Session.tsx", () => ({ useMember: () => session.member }))

setupViewTests()

describe("what screens have shown", () => {
  it("is kept for one Member of one Household only", () => {
    const seen: Kept[] = []
    const Probe = () => {
      const kept = useKept()
      if (kept !== undefined) seen.push(kept)
      return null
    }
    const tree = () => (
      <KeptProvider>
        <Probe />
      </KeptProvider>
    )
    session.member = marta
    const { rerender } = render(tree())
    seen.at(-1)?.libraries.set("", [])
    rerender(tree())
    expect(seen.at(-1)?.libraries.size).toBe(1)

    session.member = { ...marta, householdId: Option.none() }
    rerender(tree())
    expect(seen.at(-1)?.libraries.size).toBe(0)
  })
})
