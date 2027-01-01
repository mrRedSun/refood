import { assert, describe, it } from "@effect/vitest"
import { DateTime, Duration, Option } from "effect"
import {
  dishOf,
  fittingArticle,
  fittingPhotos,
  fittingPlainPhotos,
  nextTry,
  searchNames,
  searchWords,
  triesUsedUp,
  unusedFirst
} from "../src/index.ts"
import { CommonsFile, type PhotoCandidate } from "../src/Photo.ts"

describe("the chef's plain dish names", () => {
  it("keeps the names that can be used", () => {
    assert.deepStrictEqual(dishOf("Рис з яйцем", { en: " fried rice ", uk: "смажений рис" }), {
      title: "Рис з яйцем",
      en: "fried rice",
      uk: "смажений рис"
    })
  })

  it("leaves out a missing or odd name instead of refusing", () => {
    for (const names of [
      undefined,
      null,
      "fried rice",
      {},
      { en: 3, uk: null },
      { en: "", uk: "   " },
      { en: "смажений рис", uk: "fried rice" },
      { en: "a\nb", uk: "р".repeat(61) },
      { en: "12" }
    ]) {
      assert.deepStrictEqual(dishOf("Рис", names), { title: "Рис" }, JSON.stringify(names))
    }
  })

  it.each([
    [
      ["baked cod", "fish gratin"],
      ["baked cod", "fish gratin"]
    ],
    [
      [" chia pudding ", "pudding", "overnight oats"],
      ["chia pudding", "overnight oats"]
    ],
    [
      ["meatballs", "turkey meatballs", "meat balls"],
      ["meatballs", "turkey meatballs"]
    ],
    [["pasta", "fish fillet", "chicken breast", "buckwheat", "cottage cheese", "chicken soup"], ["chicken soup"]],
    [["Cod Gratin", "cod gratin", "Parmesan cod"], ["Cod Gratin"]],
    [[7, "", "тріска", "a\nb", "x".repeat(61), "fish cakes"], ["fish cakes"]]
  ])("keeps up to two usable plainer names of %j", (plainer, kept) => {
    assert.deepStrictEqual<readonly string[] | undefined>(dishOf("Cod", { en: "parmesan cod", plainer }).plainer, kept)
  })

  it("has no plainer names when none can be used", () => {
    for (const plainer of [undefined, null, "baked cod", [], ["pasta", 3], {}]) {
      assert.deepStrictEqual(
        dishOf("Cod", { en: "cod", plainer }),
        { title: "Cod", en: "cod" },
        JSON.stringify(plainer)
      )
    }
  })

  it("searches in the title's language first, then in the other", () => {
    assert.deepStrictEqual(searchNames({ title: "Мамин борщ", en: "borscht" }), [
      { language: "uk", text: "Мамин борщ" },
      { language: "en", text: "borscht" }
    ])
    assert.deepStrictEqual(searchNames({ title: "Quick rice", uk: "смажений рис" }), [
      { language: "en", text: "Quick rice" },
      { language: "uk", text: "смажений рис" }
    ])
  })
})

describe("fittingArticle", () => {
  it.each([
    ["egg fried rice", "Fried rice"],
    ["syrniki with raisins", "Syrniki"],
    ["борщ з яловичиною", "Борщ"],
    ["сирники", "Сирники"],
    ["mashed potatoes", "Mashed potato"],
    ["chicken soup with noodles", "Chicken soup"],
    ["холодник", "Холодник (страва)"],
    ["салат цезар", "Цезар (салат)"],
    ["spaghetti carbonara", "Carbonara"],
    ["салат олів'є", "Олів'є (салат)"]
  ])("takes the article about %s: %s", (name, title) => {
    assert.isTrue(fittingArticle(name, title))
  })

  it.each([
    ["egg fried rice", "Fried egg"],
    ["egg fried rice", "Egg fried rice protests"],
    ["egg fried rice", "Yangzhou fried rice"],
    ["egg fried rice", "Rice"],
    ["tuna tomato olive penne pasta", "Spaghetti alla puttanesca"],
    ["tuna tomato olive penne pasta", "List of pasta"],
    ["tuna tomato olive penne pasta", "List of Italian foods and drinks"],
    ["tuna tomato olive penne pasta", "Pasta"],
    ["сирники", "Саксонські сирники"],
    ["сирники", "Сирники (Луцький район)"],
    ["сирники", "Сирник та північне світло"],
    ["борщ з яловичиною", "Борщ київський"],
    ["борщ з яловичиною", "Борщ український з пампушками"],
    ["green borscht", "Borscht"],
    ["chicken kyiv", "Kyiv"],
    ["spaghetti carbonara", "Spaghetti"],
    ["beef stew", "Stew"],
    ["тушкований хек з овочами", "Кальдейрада"],
    ["тушкований хек з овочами", "Грецька кухня"],
    ["тушкований хек з овочами", "Алжирська кухня"],
    ["тушкований хек з овочами", "Дитяче меню"],
    ["", "Borscht"]
  ])("refuses for %s the article %s", (name, title) => {
    assert.isFalse(fittingArticle(name, title))
  })
})

const candidate = (title: string, articleLead = false): PhotoCandidate => ({
  ref: { _tag: "Commons", file: CommonsFile.make(title) },
  title,
  thumbnailUrl: "https://upload.wikimedia.org/x.jpg",
  imageUrl: "https://upload.wikimedia.org/x.jpg",
  credit: { license: "CC0", sourceUrl: "https://commons.wikimedia.org/wiki/x", author: Option.none() },
  ...(articleLead ? { articleLead } : {})
})

describe("fittingPhotos", () => {
  it("takes an article's lead image first, whatever its file is called", () => {
    const fitting = fittingPhotos({ title: "Деруни" }, [
      candidate("Деруни зі сметаною.jpg"),
      candidate("Kartoffelpuffer.jpg", true)
    ])
    assert.deepStrictEqual(
      fitting.map(({ title }) => title),
      ["Kartoffelpuffer.jpg", "Деруни зі сметаною.jpg"]
    )
  })

  it("takes a file only when its name says it shows the dish", () => {
    const dish = { title: "Паста з тунцем", en: "tuna pasta" }
    const titles = ["Pasta.jpg", "Tuna.jpg", "Church of the tuna pasta village.jpg", "Penne with tuna - pasta.jpg"]
    assert.deepStrictEqual(
      fittingPhotos(
        dish,
        titles.map((title) => candidate(title))
      ).map(({ title }) => title),
      ["Penne with tuna - pasta.jpg"]
    )
  })
})

describe("fittingPlainPhotos", () => {
  const titles = (name: string, ...files: string[]) =>
    fittingPlainPhotos(
      name,
      files.map((file) => candidate(file))
    ).map(({ title }) => title)

  it.each([
    ["fusilli pasta", "Uncooked fusilli pasta"],
    ["buckwheat porridge", "Raw buckwheat porridge"],
    ["fish fillets", "Raw frozen fish fillets"],
    ["chocolate cookies", "Chocolate cookie dough cookies"],
    ["pancakes", "Pancake batter for pancakes"],
    ["vegetable soup", "Vegetable soup ingredients"],
    ["meatballs", "Unbaked meatballs"],
    ["dumplings", "Preparing dumplings"],
    ["breaded cod", "Breaded cod product recall package"],
    ["fish fingers", "Fish fingers box label"],
    ["fish fingers", "Fish fingers packaging"]
  ])("refuses for %s the heading %s", (name, heading) => {
    assert.deepStrictEqual(titles(name, heading), [])
  })

  it("takes such a heading when the name says the same", () => {
    assert.deepStrictEqual(titles("cookie dough", "Cookie dough.jpg"), ["Cookie dough.jpg"])
    assert.deepStrictEqual(titles("frozen yogurt", "Frozen yogurt.jpg"), ["Frozen yogurt.jpg"])
    assert.deepStrictEqual(titles("lunch box", "Lunch box.jpg"), ["Lunch box.jpg"])
  })

  it("keeps the strict rule, and refuses a raw lead image too", () => {
    assert.deepStrictEqual(titles("chicken curry", "Curry.jpg", "Green chicken curry.jpg"), ["Green chicken curry.jpg"])
    assert.deepStrictEqual(fittingPlainPhotos("dumplings", [candidate("Raw dumplings.jpg", true)]), [])
  })
})

describe("unusedFirst", () => {
  const from = (page: string): PhotoCandidate => ({
    ...candidate(`${page}.jpg`),
    credit: { license: "CC0", sourceUrl: page, author: Option.none() }
  })
  const order = (used: string[], ...pages: string[]) =>
    unusedFirst(pages.map(from), new Set(used)).map(({ credit }) => credit.sourceUrl)

  it("lets a photo already shown give way to another, and keeps it when there is no other", () => {
    assert.deepStrictEqual(order(["a", "c"], "a", "b", "c", "d"), ["b", "d", "a", "c"])
    assert.deepStrictEqual(order(["a"], "a"), ["a"])
    assert.deepStrictEqual(order([], "a", "b"), ["a", "b"])
  })
})

describe("nextTry", () => {
  const createdAt = DateTime.makeUnsafe("2027-01-01T00:00:00Z")
  const after = (attempts: number, wait: Duration.Duration, now = createdAt) =>
    Option.map(nextTry({ attempts, createdAt, now, wait }), (due) => DateTime.distance(now, due))

  it("waits longer each time, and at least as long as the sources ask", () => {
    assert.deepStrictEqual(after(0, Duration.zero), Option.some(Duration.minutes(2)))
    assert.deepStrictEqual(after(2, Duration.zero), Option.some(Duration.minutes(20)))
    assert.deepStrictEqual(after(0, Duration.hours(8)), Option.some(Duration.hours(8)))
  })

  it("gives up after its tries or a day", () => {
    assert.deepStrictEqual(after(6, Duration.zero), Option.none())
    assert.deepStrictEqual(after(0, Duration.hours(25)), Option.none())
    assert.deepStrictEqual(after(5, Duration.zero, DateTime.add(createdAt, { hours: 13 })), Option.none())
    assert.isFalse(triesUsedUp(6))
    assert.isTrue(triesUsedUp(7))
  })
})

describe("searchWords", () => {
  it("gives the words a photo's name has to hold", () => {
    for (const [name, words] of [
      ["lemon baked salmon with potatoes", "lemon baked salmon"],
      ["garlic shrimp with rice", "garlic shrimp"],
      ["Green Borscht", "green borscht"],
      ["macaroni and cheese", "macaroni and cheese"],
      ["pasta with tuna", "pasta with tuna"],
      ["chicken soup with noodles", "chicken soup with noodles"],
      ["", ""]
    ] as const) {
      assert.strictEqual(searchWords(name), words, name)
    }
  })
})
