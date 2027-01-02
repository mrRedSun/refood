import type { Repositories } from "@refood/mcp-server"
import { Effect } from "effect"

// A Household's repositories for an evaluation or a test that reaches none of them, or only a few.

const unused = () => Effect.die("not used by the evaluation")
const never = Effect.die("not used by the evaluation")

export const unusedRepositories = (pantry: Repositories["pantry"]): Repositories => ({
  recipes: {
    create: unused,
    get: unused,
    revise: unused,
    remove: unused,
    history: unused,
    list: unused,
    listDeleted: unused,
    undelete: unused
  },
  plans: {
    forWeek: unused,
    create: unused,
    addSlot: unused,
    remove: unused,
    updateSlot: unused,
    removeSlot: unused,
    setProgress: unused,
    holds: Effect.succeed([])
  },
  lists: { forPlan: unused, get: unused, latest: never, create: unused, setItems: unused, remove: unused },
  checkpoints: {
    open: never,
    close: unused,
    state: unused,
    summary: unused,
    recent: unused,
    standings: unused,
    undo: unused
  },
  notes: { list: never, dated: never, create: unused, update: unused, remove: unused },
  pantry,
  products: { proposedPhoto: () => Effect.succeedNone, shownTo: () => Effect.succeed([]) },
  household: never
})
