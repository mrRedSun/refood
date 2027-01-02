import { RecipeRevisionId, Servings } from "@refood/domain"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { parseWeek } from "../src/features/plan/model/week.ts"
import { liveNow, type LiveTimer } from "../src/features/cooking/live/liveCooking.ts"
import {
  admit,
  hasProgress,
  kitchenReducer,
  sessionLifetimeMs,
  type Dish,
  type InProgress,
  type KitchenEvent
} from "../src/features/cooking/model/kitchen.ts"
import { encodeCooking, restoreCooking } from "../src/features/cooking/model/stored.ts"
import { recipeIds } from "./kitchen.ts"

const saved = 1_000_000

const syrnyky: Dish = {
  recipeId: recipeIds.syrnyky,
  revisionId: recipeIds.second,
  title: "Syrnyky",
  locale: "en",
  cues: ["Mix", "Rest", "Fry"],
  initialServings: Servings.make(2),
  plan: Option.none()
}
const borshch: Dish = { ...syrnyky, recipeId: recipeIds.borshch, title: "Borshch" }

const after = (events: readonly KitchenEvent[], from: Option.Option<InProgress> = Option.none()) =>
  events.reduce(kitchenReducer, from)

const open = (dish: Dish, now = saved): KitchenEvent => ({ _tag: "Opened", dish, now })
const act = (event: Extract<KitchenEvent, { _tag: "Acted" }>["event"], now = saved): KitchenEvent => ({
  _tag: "Acted",
  recipeId: recipeIds.syrnyky,
  event,
  now
})

const timer = { _tag: "Running" as const, durationMs: 300_000, endsAt: saved + 300_000 }

const underWay = after([
  open(syrnyky),
  act({ _tag: "WentTo", step: 2 }),
  act({ _tag: "Checked", ingredient: 1, on: true }),
  act({ _tag: "TimerChanged", id: "1:0", step: 1, state: timer })
])
const cooking = Option.getOrThrow(underWay)

describe("the cooking in progress", () => {
  it("keeps its place, timers and servings when its screen is opened again", () => {
    const week = parseWeek("2027-01-04")
    const again = after([open({ ...syrnyky, initialServings: Servings.make(6), plan: week }, saved + 1)], underWay)
    expect(Option.getOrThrow(again).session).toEqual(cooking.session)
    expect(Option.getOrThrow(again).dish).toMatchObject({ initialServings: 2, plan: week })
  })

  it("takes the servings asked for while nothing has been done", () => {
    const six = Servings.make(6)
    const reopened = after([open(syrnyky), open({ ...syrnyky, initialServings: six })])
    expect(Option.getOrThrow(reopened).session.servings).toBe(6)
    expect(hasProgress(Option.getOrThrow(reopened))).toBe(false)
  })

  it("keeps step and timers over an edited Recipe, and drops the ticks", () => {
    const revisionId = RecipeRevisionId.make(recipeIds.first)
    const edited = Option.getOrThrow(after([open({ ...syrnyky, revisionId, cues: ["Mix", "Fry"] })], underWay))
    expect(edited.session).toMatchObject({ step: 1, stepCount: 2, checked: new Set() })
    expect(Object.keys(edited.session.timers)).toEqual(["1:0"])
  })

  it("does not give way to a second Recipe until it is ended", () => {
    expect(admit(underWay, recipeIds.borshch)).toBe("busy")
    expect(after([open(borshch)], underWay)).toBe(underWay)
    const ended = after([{ _tag: "Ended", recipeId: recipeIds.syrnyky }, open(borshch)], underWay)
    expect(Option.getOrThrow(ended).dish.title).toBe("Borshch")
  })

  it("gives way to a second Recipe while nothing has been done", () => {
    expect(Option.getOrThrow(after([open(syrnyky), open(borshch)])).dish.title).toBe("Borshch")
  })

  it("starts over once ended", () => {
    const again = after([{ _tag: "Ended", recipeId: recipeIds.syrnyky }, open(syrnyky)], underWay)
    expect(Option.getOrThrow(again).session).toMatchObject({ step: 0, timers: {} })
  })

  it("expires once its last timer is long over", () => {
    const limit = saved + 300_000 + sessionLifetimeMs
    expect(Option.isSome(after([{ _tag: "Ticked", now: limit }], underWay))).toBe(true)
    expect(after([{ _tag: "Ticked", now: limit + 1 }], underWay)).toEqual(Option.none())
  })
})

describe("the cooking kept across a reload", () => {
  const text = encodeCooking(cooking)

  it("comes back as it was while its timer runs", () => {
    expect(restoreCooking(text, saved + 60_000)).toEqual(underWay)
    const planned = { ...cooking, dish: { ...syrnyky, plan: parseWeek("2027-01-04") } }
    expect(restoreCooking(encodeCooking(planned), saved)).toEqual(Option.some(planned))
  })

  it("comes back with a timer that ran out marked as finished then", () => {
    const back = Option.getOrThrow(restoreCooking(text, saved + 900_000))
    expect(back.session.timers["1:0"]?.finishedAt).toEqual(Option.some(saved + 300_000))
  })

  it("is not taken up once expired, or when it cannot be read", () => {
    expect(restoreCooking(text, saved + 300_000 + sessionLifetimeMs + 1)).toEqual(Option.none())
    for (const bad of ["", "{", "null", '{"format":1}', text.replaceAll('"servings":2', '"servings":0')]) {
      expect(restoreCooking(bad, saved)).toEqual(Option.none())
    }
  })
})

describe("what the pill shows", () => {
  const running = (key: string, endsAt: number): LiveTimer => ({
    key,
    step: 1,
    cue: key,
    state: { _tag: "Running", durationMs: 60_000, endsAt }
  })
  const paused: LiveTimer = { key: "p", step: 0, cue: "p", state: { _tag: "Paused", durationMs: 9, remainingMs: 5 } }

  it("is the step with no timer", () => {
    expect(liveNow([], saved)).toEqual({ kind: "step" })
  })

  it("is the timer that ends first, and a paused one only when none runs", () => {
    expect(liveNow([paused, running("late", saved + 9000), running("soon", saved + 4000)], saved)).toMatchObject({
      kind: "counting",
      timer: { key: "soon" },
      leftMs: 4000,
      more: 2
    })
    expect(liveNow([paused], saved)).toMatchObject({ kind: "paused", leftMs: 5 })
  })

  it("is an ended timer over any running one, the longest waiting first", () => {
    expect(
      liveNow([running("run", saved + 9000), running("new", saved), running("old", saved - 1)], saved)
    ).toMatchObject({ kind: "ended", timer: { key: "old" }, more: 2 })
  })
})
