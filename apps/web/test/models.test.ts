import { referenceFoods } from "@refood/domain"
import { Schema } from "effect"
import { RecipeContent } from "@refood/domain"
import { PositiveQuantity, Servings, scaleRecipe } from "@refood/domain"
import { idle, remainingMs, start } from "@refood/ui"
import { Option } from "effect"
import { describe, expect, it } from "vitest"
import { findDurations } from "../src/features/cooking/model/duration.ts"
import { newlyDone, sessionReducer, startSession, stepDurations } from "../src/features/cooking/model/session.ts"
import { parseLibrarySearch, parseCookSearch } from "../src/features/search.ts"
import { confidenceText, formatAmount } from "../src/features/recipes/model/amounts.ts"
import { lineDiff, revisionLines } from "../src/features/recipes/model/diff.ts"
import { draftOf, parseDraft } from "../src/features/recipes/model/draft.ts"
import { editing, importReducer, importRequest } from "../src/features/recipes/model/importing.ts"
import { filterRecipes } from "../src/features/recipes/model/library.ts"
import { ApiUnavailable } from "../src/api/WebApi.ts"
import { isImmersive } from "../src/app/tabs.ts"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"
import { borshch, recipeIds, stage, syrnyky, syrnykyContent } from "./kitchen.ts"

const seconds = (text: string) => findDurations(text).map((match) => match.seconds)

describe("durations in step text", () => {
  it.each([
    ["Fry for 5 minutes on each side.", [300]],
    ["Simmer 1 hour 20 minutes.", [4800]],
    ["Варити 1 год 20 хв.", [4800]],
    ["Запікати 1,5 години, потім 30 секунд.", [5400, 30]],
    ["Тушкувати 10–12 хвилин.", [600]],
    ["Boil 2 min, then rest for 10 min.", [120, 600]],
    ["Bake at 180 °C until golden.", []],
    ["Add 2 hot peppers and 3 mint leaves.", []],
    ["Cook 0 minutes.", []]
  ])("reads %s", (text, expected) => {
    expect(seconds(text)).toEqual(expected)
  })

  it("adds a stored step timer only when the text does not say it", () => {
    expect(stepDurations({ text: "Fry 5 minutes.", timerSeconds: Option.some(300) })).toEqual([300])
    expect(stepDurations({ text: "Rest.", timerSeconds: Option.some(120) })).toEqual([120])
  })
})

describe("a CookingSession", () => {
  const base = startSession(3, Servings.make(2))
  const running = sessionReducer(base, {
    _tag: "TimerChanged",
    id: "1:0",
    step: 1,
    state: start(idle(300_000), 1_000)
  })

  it("keeps the step within the recipe", () => {
    expect(sessionReducer(base, { _tag: "WentTo", step: 9 }).step).toBe(2)
    expect(sessionReducer(base, { _tag: "WentTo", step: -1 }).step).toBe(0)
  })

  it("computes what is left from the end time, however long the page slept", () => {
    const timer = running.timers["1:0"]
    expect(timer && remainingMs(timer.state, 61_000)).toBe(240_000)
    expect(newlyDone(running, 300_999)).toEqual([])
  })

  it("records when a timer ran out, not when it was noticed, and only once", () => {
    const later = sessionReducer(running, { _tag: "Ticked", now: 900_000 })
    expect(later.timers["1:0"]?.finishedAt).toEqual(Option.some(301_000))
    expect(newlyDone(later, 900_000)).toEqual([])
    expect(sessionReducer(later, { _tag: "Dismissed", id: "1:0" }).timers).toEqual({})
  })

  it("ticks ingredients off and on", () => {
    const on = sessionReducer(base, { _tag: "Checked", ingredient: 1, on: true })
    expect([...on.checked]).toEqual([1])
    expect(sessionReducer(on, { _tag: "Checked", ingredient: 1, on: false }).checked.size).toBe(0)
  })
})

describe("amounts", () => {
  it("scales with the servings and keeps each confidence", () => {
    const doubled = scaleRecipe(syrnykyContent, Servings.make(4))
    expect(doubled.ingredients[0]?.amount).toEqual(Option.some({ quantity: PositiveQuantity.make(800), unit: "g" }))
    expect(doubled.ingredients[1]?.confidence).toEqual(syrnykyContent.ingredients[1]?.confidence)
  })

  it("writes units and fractions as each language does", () => {
    const cups = { quantity: PositiveQuantity.make(1.5), unit: "cup" } as const
    expect(formatAmount(en, "en", cups)).toBe("1.5 cups")
    expect(formatAmount(uk, "uk", cups)).toBe("1,5 чашки")
  })

  it("marks a reading from a frame as unverified", () => {
    expect(confidenceText(en, { _tag: "FromFrame", media: "photo", index: 0 })).toMatchObject({
      level: "unverified",
      label: "Unverified: read from a photo"
    })
  })
})

describe("the library", () => {
  it("narrows by every selected filter", () => {
    expect(filterRecipes([syrnyky, borshch], ["protein"], referenceFoods)).toEqual([syrnyky])
    expect(filterRecipes([syrnyky, borshch], ["photo", "quick"], referenceFoods)).toEqual([syrnyky])
    // An approximate total counts as light; syrnyky have a spoon of sugar in them.
    expect(filterRecipes([syrnyky, borshch], ["light"], referenceFoods)).toEqual([syrnyky])
  })

  it("takes a partial total as a floor: enough protein counts, and light never does", () => {
    const content = Schema.decodeUnknownSync(RecipeContent)({
      title: "Stew",
      locale: "en",
      servings: 1,
      totalMinutes: 120,
      ingredients: ["Beef", "Stardust"].map((name, index) => ({
        name,
        amount: { quantity: 200, unit: "g" },
        confidence: null,
        grams: null,
        nutrition: index === 0 ? { kcal: 200, proteinG: 26, fatG: 10, carbsG: 0 } : null
      })),
      steps: [{ text: "Fry.", timerSeconds: 300 }]
    })
    const stew = { ...borshch, content }
    expect(filterRecipes([stew], ["protein"], referenceFoods)).toEqual([stew])
    expect(filterRecipes([stew], ["light"], referenceFoods)).toEqual([])
    // Its total time counts, not the shorter sum of its timers.
    expect(filterRecipes([stew], ["quick"], referenceFoods)).toEqual([])
  })

  it("reads only well-formed state from the URL", () => {
    expect(parseLibrarySearch({ q: "soup", filters: ["quick"], view: "trash", job: "nope" })).toEqual({
      q: "soup",
      filters: ["quick"],
      view: "trash"
    })
    expect(parseLibrarySearch({ filters: ["sweet"] })).toEqual({})
    expect(parseCookSearch({ servings: 0, lang: "uk" })).toEqual({ lang: "uk" })
    expect(isImmersive("/recipes/abc/cook")).toBe(true)
    expect(isImmersive("/recipes/abc")).toBe(false)
  })
})

describe("the manual editor", () => {
  const draft = draftOf(syrnykyContent)

  it("keeps an untouched recipe as it was", () => {
    expect(parseDraft(draft)).toEqual({ _tag: "Valid", content: syrnykyContent })
  })

  const detailed = Schema.decodeUnknownSync(Schema.toType(RecipeContent))({
    title: "Beets",
    locale: "en",
    servings: 2,
    description: "Sweet and simple.",
    totalMinutes: 25,
    equipment: ["saucepan, 2 l"],
    storage: "Two days in the fridge.",
    ingredients: ["dill", "beetroot"].map((name) => ({
      name,
      amount: Option.some({ quantity: 100, unit: "g" }),
      confidence: Option.none(),
      grams: Option.none(),
      nutrition: Option.none(),
      note: `chopped ${name}`,
      asWritten: "1 cup"
    })),
    steps: [
      {
        title: "Cook",
        text: "Cook it all.",
        timerSeconds: Option.some(1200),
        doneWhen: "Tender.",
        why: "Slow heat keeps the colour.",
        handsOn: false,
        heat: { _tag: "Hob", level: "low" },
        uses: [
          { ingredient: 0, amount: { quantity: 100, unit: "g" } },
          { ingredient: 1, amount: { quantity: 100, unit: "g" } }
        ]
      }
    ]
  })

  it("keeps everything it has no field for", () => {
    expect(parseDraft(draftOf(detailed))).toEqual({ _tag: "Valid", content: detailed })
  })

  it("lets a Member reword or empty a step's why, and refuses a fourth", () => {
    const edited = draftOf(detailed)
    const withWhys = (whys: readonly string[]) =>
      parseDraft({ ...edited, steps: whys.flatMap((why) => edited.steps.map((step) => ({ ...step, why }))) })
    const reworded = withWhys([" Colour stays. ", ""])
    expect(reworded._tag === "Valid" ? reworded.content.steps.map((step) => step.why) : reworded).toEqual([
      "Colour stays.",
      undefined
    ])
    expect(withWhys(["a", "b", "c", "d"])).toEqual({ _tag: "Invalid", problem: { _tag: "TooManyWhys" } })
  })

  it("moves a step's uses with their ingredient lines, and drops what a retyped amount made stale", () => {
    const edited = draftOf(detailed)
    const [, beetroot] = edited.ingredients
    const parsed = parseDraft({
      ...edited,
      ingredients: beetroot === undefined ? [] : [{ ...beetroot, quantity: "300" }]
    })
    expect(parsed._tag).toBe("Valid")
    if (parsed._tag === "Valid") {
      expect(parsed.content.steps[0]?.uses).toEqual([{ ingredient: 0 }])
      expect(parsed.content.ingredients[0]?.note).toBe("chopped beetroot")
      expect(parsed.content.ingredients[0]?.asWritten).toBeUndefined()
    }
  })

  it("settles an estimate the Member retypes", () => {
    const ingredients = draft.ingredients.map((line) => (line.name === "sugar" ? { ...line, quantity: "2" } : line))
    const parsed = parseDraft({ ...draft, ingredients })
    expect(parsed._tag === "Valid" && parsed.content.ingredients[2]?.confidence).toEqual(Option.none())
  })

  it("drops confidence, grams and nutrition when an ingredient is renamed", () => {
    const ingredients = draft.ingredients.map((line) => (line.name === "flour" ? { ...line, name: "oatmeal" } : line))
    const parsed = parseDraft({ ...draft, ingredients })
    expect(parsed._tag).toBe("Valid")
    if (parsed._tag === "Valid") {
      expect(parsed.content.ingredients[1]?.confidence).toEqual(Option.none())
      expect(parsed.content.ingredients[1]?.grams).toEqual(Option.none())
      expect(parsed.content.ingredients[1]?.nutrition).toEqual(Option.none())
    }
  })

  it("names the first field to fix", () => {
    expect(parseDraft({ ...draft, title: " " })).toEqual({ _tag: "Invalid", problem: { _tag: "Title" } })
    expect(parseDraft({ ...draft, servings: "1.5" })).toEqual({ _tag: "Invalid", problem: { _tag: "Servings" } })
    const ingredients = draft.ingredients.map((line, i) => (i === 1 ? { ...line, quantity: "a lot" } : line))
    expect(parseDraft({ ...draft, ingredients })).toEqual({
      _tag: "Invalid",
      problem: { _tag: "Amount", position: 2 }
    })
  })
})

describe("revision diffs", () => {
  it("keeps shared lines out of a line diff", () => {
    expect(lineDiff(["a", "b", "c"], ["a", "c", "d"])).toEqual([
      { kind: "removed", text: "b" },
      { kind: "added", text: "d" }
    ])
  })

  it("shows changed amounts with their confidence", () => {
    const after = {
      ...syrnykyContent,
      ingredients: syrnykyContent.ingredients.map((i) => ({ ...i, confidence: Option.none() }))
    }
    expect(revisionLines(en, "en", syrnykyContent, after)).toContainEqual({
      kind: "removed",
      text: "flour: 3 tbsp (Unverified: read from a video frame)"
    })
  })
})

describe("imports", () => {
  const none = { link: "", text: "", file: Option.none() }

  it("checks what was typed", () => {
    expect(importRequest("link", { ...none, link: "http://example.org" })).toBe("invalidLink")
    expect(importRequest("video", { ...none, link: "https://example.org/v" })).toBe("invalidVideo")
    expect(importRequest("video", { ...none, link: "https://youtu.be/abc" })).toEqual({
      _tag: "Video",
      url: "https://youtu.be/abc"
    })
    expect(importRequest("text", { ...none, text: "  " })).toBe("emptyText")
    expect(importRequest("photo", none)).toBe("noPhoto")
  })

  it("keeps the last stage through a lost connection and resumes the same job", () => {
    const progress = { stage: stage("Downloading"), recipeId: Option.none() }
    const following = importReducer(importReducer(editing, { _tag: "Started", jobId: recipeIds.job }), {
      _tag: "Progressed",
      progress
    })
    const lost = importReducer(following, { _tag: "Lost", failure: new ApiUnavailable({ cause: "offline" }) })
    expect(lost._tag).toBe("Disconnected")
    // A new round, so the job is listened to again.
    expect(importReducer(lost, { _tag: "Reconnected" })).toEqual({ ...following, round: 1 })
  })
})

describe("editing a step that names its ingredients", () => {
  const butter = Schema.decodeUnknownSync(RecipeContent)({
    title: "Соус",
    locale: "uk",
    servings: 2,
    ingredients: [
      { name: "Масло", amount: { quantity: 20, unit: "g" }, confidence: null, grams: null, nutrition: null },
      { name: "Борошно", amount: { quantity: 30, unit: "g" }, confidence: null, grams: null, nutrition: null }
    ],
    steps: [
      {
        text: "Розтопіть {{0|масла}} і всипте {{1|борошна}}.",
        timerSeconds: null,
        uses: [
          { ingredient: 0, amount: { quantity: 20, unit: "g" } },
          { ingredient: 1, amount: { quantity: 30, unit: "g" } }
        ]
      }
    ]
  })
  const opened = draftOf(butter)
  const saved = (change: Partial<typeof opened>) => {
    const parsed = parseDraft({ ...opened, ...change })
    return parsed._tag === "Valid" ? parsed.content.steps[0] : undefined
  }
  const typed = (text: string) => saved({ steps: opened.steps.map((step) => ({ ...step, text })) })?.text

  it("shows the words alone and saves an untouched sentence as it was", () => {
    expect(opened.steps[0]?.text).toBe("Розтопіть масла і всипте борошна.")
    expect(saved({})).toEqual(butter.steps[0])
  })

  it("keeps the references when the lines are reordered, and the words of a removed one", () => {
    const [oil, flour] = opened.ingredients
    if (oil === undefined || flour === undefined) throw new Error("two lines expected")
    expect(saved({ ingredients: [flour, oil] })?.text).toBe("Розтопіть {{0|масла}} і всипте {{1|борошна}}.")
    expect(saved({ ingredients: [flour] })?.text).toBe("Розтопіть масла і всипте {{0|борошна}}.")
  })

  it("gives a named ingredient its retyped amount", () => {
    const ingredients = opened.ingredients.map((line) => (line.name === "Масло" ? { ...line, quantity: "25" } : line))
    expect(saved({ ingredients })?.uses?.[0]?.amount?.quantity).toBe(25)
  })

  it("puts the references back on a rewritten sentence, and lets a typed amount win", () => {
    expect(typed("Добре розтопіть масла.")).toBe("Добре розтопіть {{0|масла}}.")
    expect(typed("Розтопіть 50 г масла.")).toBe("Розтопіть 50 г масла.")
  })
})
