import { IsoDate } from "@refood/domain"
import { assert, describe, it } from "@effect/vitest"
import { Duration, Effect } from "effect"
import { makeMender, mixesScripts, polish, repairDays, repairScripts, repairStrings } from "../src/Ukrainian.ts"
import { says, scriptedModel } from "./fakes.ts"
import { evaluateUkrainian, slipsIn, ukrainianRequests } from "./support/ukrainianEvaluation.ts"

// Latin look-alikes are written as escapes where a reader could not tell them apart.
const latinO = "\u006f"
const latinA = "\u0061"
const cyrillicI = "\u0456"

/** A Thursday: this week starts on 28 December, the next on 4 January. */
const today = IsoDate.make("2026-12-31")

describe("repairing look-alike letters", () => {
  const repairs: readonly (readonly [string, string, string])[] = [
    ["a Latin letter in a Ukrainian word", `м${latinO}локо`, "молоко"],
    ["several, with a capital", `\u0043мет${latinA}н${latinA}`, "Сметана"],
    ["a word that is Latin but for one letter", `S${cyrillicI}lpo`, "Silpo"],
    ["a word with an apostrophe", `м'ясо з м'${latinO}лока`, "м'ясо з м'олока"],
    ["a word whose letters could all be either", `с${latinO}к`, "сок"],
    ["one half of a hyphenated word", `Wi-Fi-мереж${latinA}`, "Wi-Fi-мережа"]
  ]
  for (const [what, written, repaired] of repairs) {
    it(what, () => {
      assert.strictEqual(repairScripts(written), repaired)
    })
  }

  it("leaves brands, units and English alone", () => {
    const text = "Кухоль Tefal, 200 ml і 5 г, Coca-Cola, air fryer, 2 шт, pH, IKEA, Wi-Fi."
    assert.strictEqual(repairScripts(text), text)
  })

  it("leaves a Latin name or abbreviation with a Ukrainian ending", () => {
    for (const text of ["Tefal'а", "Mac’ом", "Philips'у", "SMSка", "GIFка", "COVIDу"]) {
      assert.strictEqual(repairScripts(text), text)
    }
    assert.strictEqual(repairScripts("\u004d'ясо"), "М'ясо")
  })

  it("leaves correct Ukrainian, units and foreign words alone", () => {
    const text =
      "за́мок, п’ятниця, 180 °C, 2 кВт, pH 7, вітамін B12, Омега-3, crème brûlée, jalapeño, Nescafé, e-mail, T-bone, «Сделано», Löwenbräu, XXI ст., https://refood.test/сир?id=a1"
    assert.strictEqual(repairScripts(text), text)
  })

  it("leaves a word no swap can make whole", () => {
    assert.strictEqual(repairScripts("YouTubeканал"), "YouTubeканал")
    assert.isTrue(mixesScripts("YouTubeканал"))
  })

  it("repairs every string of a call's arguments", () => {
    assert.deepStrictEqual(repairStrings({ title: `Омлет з м${latinO}локом`, steps: [{ minutes: 5, done: null }] }), {
      title: "Омлет з молоком",
      steps: [{ minutes: 5, done: null }]
    })
  })
})

describe("checking weekdays against dates", () => {
  const cases: readonly (readonly [string, string, string])[] = [
    ["a wrong month", "понеділок, 4 грудня", "понеділок, 4 січня"],
    ["a wrong weekday", "Понеділок, 5 січня", "Вівторок, 5 січня"],
    ["the date first", "5 січня (середа)", "5 січня (вівторок)"],
    ["the case of the weekday", "у п’ятницю 2 січня; у середу 2 січня", "у суботу 2 січня; у суботу 2 січня"],
    ["a table row", "| Пн | 05.01 |", "| Вт | 05.01 |"],
    ["a numeric month", "чт 31.01", "чт 31.12"],
    ["a feminine day after «у»", "у понеділок, 6 січня", "у середу, 6 січня"],
    ["a day that fits the word before it", "наступного понеділка, 5 січня", "наступного вівторка, 5 січня"],
    ["several pairs on a line", "Пн 5.01, вт 6.01 і ср 7.01", "Вт 5.01, ср 6.01 і чт 7.01"],
    ["a day in capitals", "ПН 5.01", "ВТ 5.01"],
    ["a date with its year", "понеділок, 5 січня 2027 року", "вівторок, 5 січня 2027 року"],
    ["a list", "- **Субота**: 3 січня\n- Неділя — 3 січня", "- **Неділя**: 3 січня\n- Неділя — 3 січня"]
  ]
  for (const [what, written, right] of cases) {
    it(what, () => {
      assert.strictEqual(repairDays(written, today), right)
    })
  }

  it("leaves ranges, lists and other sentences where the date is not that day's", () => {
    for (const text of [
      "Меню з понеділка по неділю, 28 грудня – 3 січня",
      "Пн–Нд, 28.12–03.01",
      "28 грудня – 3 січня (пн–нд)",
      "28–30 грудня, понеділок – середа",
      "з понеділка, 28 грудня, по неділю, 3 січня",
      "субота й неділя, 2 січня й 3 січня",
      "пн, ср, пт: 28.12, 30.12, 01.01",
      "борщ на 28 грудня, вівторок 29 грудня — суп",
      "28 грудня, понеділок, 29 грудня, вівторок",
      "у понеділок і 5 січня"
    ]) {
      assert.strictEqual(repairDays(text, today), text)
    }
  })

  it("leaves a day whose sentence, year, amount or quotation another day would break", () => {
    for (const text of [
      "наступного понеділка, 6 січня",
      "понеділок, 5 січня 2026 року",
      "понеділок, 05.01.2026",
      "субота: 5.01 грн",
      "Ви написали «понеділок, 5 січня», але це вівторок."
    ]) {
      assert.strictEqual(repairDays(text, today), text)
    }
  })

  it("leaves a past date that falls on its weekday", () => {
    const text = "у понеділок, 8 лютого, був борщ"
    assert.strictEqual(repairDays(text, IsoDate.make("2027-03-02")), text)
  })

  it("leaves right dates, dates far off and other numbers alone", () => {
    for (const text of [
      "понеділок, 4 січня",
      "п'ятниця, 1 січня",
      "понеділок, 15 березня",
      "у понеділок 4 години",
      "середа: 1.50 грн",
      "Понеділок\n5 січня"
    ]) {
      assert.strictEqual(repairDays(text, today), text)
    }
  })
})

describe("mending a streamed reply", () => {
  const replies = [
    `Візьміть м${latinO}локо та Silpo-пакет, 200 ml.`,
    "План: понеділок, 4 грудня — борщ; 5 січня (середа) — каша.",
    "| День | Дата |\n| Понеділок | 5 січня |",
    `S${cyrillicI}lpo`,
    "Меню з понеділка по неділю, 28 грудня – 3 січня: борщ.",
    "Готуємо у понеділок, 6 січня, і наступного понеділка, 6 січня.",
    "Ви написали «понеділок, 5 січня». Пн 5.01, вт 6.01 — каша, субота: 5.01 грн",
    "Tefal'а, 28–30 грудня, понеділок, 05.01.2026 і на 28 грудня, вівторок 29 грудня"
  ]
  for (const [index, reply] of replies.entries()) {
    it(`reads the same whole or in pieces (${String(index + 1)})`, () => {
      for (const size of [1, 2, 3, 7, reply.length]) {
        const mender = makeMender(today)
        let shown = ""
        for (let at = 0; at < reply.length; at += size) {
          shown += mender.push(reply.slice(at, at + size))
        }
        assert.strictEqual(shown + mender.flush(), polish(reply, today))
      }
    })
  }

  it("waits for a unit written right after a number, which is no date then", () => {
    for (const reply of ["Понеділок (5.01кг борошна).", "| Понеділок | 5.01грн |"]) {
      const mender = makeMender(today)
      const shown = Array.from(reply, (letter) => mender.push(letter)).join("")
      assert.strictEqual(shown + mender.flush(), reply)
    }
  })

  it("holds back only what may still change", () => {
    const mender = makeMender(today)
    assert.strictEqual(mender.push("Зваріть суп. Смач"), "Зваріть суп. ")
    assert.strictEqual(mender.push("ного!"), "Смачного!")
    mender.push(" Ще")
    mender.drop()
    assert.strictEqual(mender.flush(), "")
  })
})

describe("the Ukrainian evaluation", () => {
  it("counts slips by kind", () => {
    const slips = slipsIn(
      `Я додав творог і м${latinO}локо. Ти любиш tofu? Вам сподобається в понеділок 5 січня.`,
      today
    )
    assert.deepStrictEqual(slips["mixed script"], [`м${latinO}локо`])
    assert.deepStrictEqual(slips["frequent slip"], ["творог"])
    assert.deepStrictEqual(slips["Latin word"], ["tofu"])
    assert.deepStrictEqual(slips["ти and ви"], ["ти"])
    assert.deepStrictEqual(slips.gendered, ["Я додав"])
    assert.lengthOf(slips["wrong date"], 1)
  })

  it.effect("asks 20 requests and prints the totals", () =>
    Effect.gen(function* () {
      const printed: string[] = []
      yield* evaluateUkrainian(scriptedModel(says("Готово.")).layer, {
        concurrency: 4,
        patience: Duration.seconds(150),
        today,
        print: (line) => void printed.push(line)
      })
      assert.strictEqual(ukrainianRequests.length, 20)
      assert.include(printed, "mixed script: 0 of 20 replies")
      assert.include(printed, "answered: 20")
    })
  )
})
