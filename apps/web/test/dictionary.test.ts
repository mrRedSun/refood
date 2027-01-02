import { describe, expect, it } from "vitest"
import { dictionaries } from "../src/i18n/I18n.tsx"
import { en } from "../src/i18n/en.ts"
import { uk } from "../src/i18n/uk.ts"

interface Leaf {
  readonly path: string
  readonly value: unknown
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null

const leaves = (value: unknown, path = ""): readonly Leaf[] =>
  isRecord(value)
    ? Object.keys(value)
        .sort()
        .flatMap((key) => leaves(value[key], path === "" ? key : `${path}.${key}`))
    : [{ path, value }]

/** Calls a dictionary function with sample arguments of the kinds its parameters take. */
const sample = (value: unknown, path: string): unknown => {
  if (typeof value !== "function") return value
  const args: Readonly<Record<string, readonly unknown[]>> = {
    "profile.householdLine": ["Koval kitchen", 2],
    "profile.inviteTitle": ["Koval kitchen"],
    "profile.inviteHint": ["Koval kitchen", new Date("2027-01-07T09:00:00Z")],
    "chat.untitled": [new Date("2027-01-07T09:00:00Z")],
    "plan.slotTitle": ["Вечеря", "понеділок"],
    "shopping.price": [2, "л"],
    "kitchen.history.date": [new Date("2027-01-07T09:00:00Z")],
    "kitchen.cooking.finished": [1, new Date("2027-01-07T09:00:00Z")],
    "kitchen.cooking.duration": [1, 2, 3],
    "kitchen.failures.photoOutage": [{ _tag: "Silent" }],
    "mealPrep.mapMeal": ["пн", "вечеря"],
    "timer.readyAt": [new Date("2027-01-07T09:00:00Z")],
    "timer.clearAllText": [["Суп", "Гречка"]]
  }
  // Every other function takes counts, positions or names, and a number or word reads as any of them.
  return Reflect.apply(value, undefined, args[path] ?? [2, 3, "Борщ"].slice(0, value.length))
}

describe("dictionaries", () => {
  it("calls a Household домогосподарство, never родина", () => {
    const texts = leaves(uk).map((leaf) => String(sample(leaf.value, leaf.path)))
    expect(texts.filter((text) => /родин(?!к)/iu.test(text))).toEqual([])
  })

  it("has the same keys in English and Ukrainian", () => {
    expect(leaves(uk).map((leaf) => leaf.path)).toEqual(leaves(en).map((leaf) => leaf.path))
    expect(Object.keys(dictionaries).sort()).toEqual(["en", "uk"])
  })

  it.each(["en", "uk"] as const)("gives every key in %s a non-empty string", (locale) => {
    for (const { path, value } of leaves(dictionaries[locale])) {
      const text = sample(value, path)
      expect(typeof text, path).toBe("string")
      expect(String(text).trim(), path).not.toBe("")
    }
  })

  it("takes the same placeholders in both languages", () => {
    const arity = (value: unknown) => (typeof value === "function" ? value.length : -1)
    const ukLeaves = new Map(leaves(uk).map((leaf) => [leaf.path, leaf.value]))
    for (const { path, value } of leaves(en)) {
      expect(arity(ukLeaves.get(path)), path).toBe(arity(value))
    }
  })

  it("writes Ukrainian in Ukrainian, except names that stay as they are", () => {
    // A product and its quantity, or a quoted string, have no words of their own.
    // A day and a meal joined are already words of the Member's language.
    const sameInBoth = new Set([
      "appName",
      "profile.telegram",
      "kitchen.confidence.quoted",
      "chatCards.weekDraft.mealOf"
    ])
    const cyrillic = /\p{Script=Cyrillic}/u
    for (const { path, value } of leaves(uk)) {
      const text = sample(value, path)
      if (!sameInBoth.has(path)) expect(String(text), path).toMatch(cyrillic)
    }
  })

  it("puts the count into the right Ukrainian form", () => {
    expect(uk.profile.householdLine("Дім", 1)).toBe("Дім · 1 учасник")
    expect(uk.profile.householdLine("Дім", 3)).toBe("Дім · 3 учасники")
    expect(uk.profile.householdLine("Дім", 5)).toBe("Дім · 5 учасників")
    expect(uk.timer.changeLabel(-1)).toBe("Зменшити на 1 хвилину")
    expect(uk.timer.changeLabel(5)).toBe("Додати 5 хвилин")
    expect([2, 3, 5].map(uk.timer.clearAllTitle)).toEqual([
      "Прибрати обидва таймери?",
      "Прибрати всі 3 таймери?",
      "Прибрати всі 5 таймерів?"
    ])
    expect(en.profile.householdLine("Home", 1)).toBe("Home · 1 member")
    expect(en.profile.householdLine("Home", 2)).toBe("Home · 2 members")
  })
})

describe("the invite hint", () => {
  it("ends with one full stop, though a Ukrainian date ends with one of its own", () => {
    for (const dictionary of [en, uk]) {
      const hint = dictionary.profile.inviteHint("Koval kitchen", new Date("2027-01-07T09:00:00Z"))
      expect(hint.endsWith(".")).toBe(true)
      expect(hint.endsWith("..")).toBe(false)
    }
  })
})
