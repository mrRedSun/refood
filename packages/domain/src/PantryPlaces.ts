import { sameFoodWord } from "./FoodWords.ts"
import { matchNames, type PantryItem, pantryNameKey, type PantryPlace, wordsOf } from "./Pantry.ts"

// Where a food is usually kept, by its name. It is a proposal only: a Member can always choose
// another place, and food the Pantry holds stays where it is.

const list = (foods: string): readonly string[] => foods.split(" ")
const phrases = (...all: readonly string[]): readonly (readonly string[])[] => all.map(list)

/** A name says what comes beside the food after one of these: "тунець в олії", "butter without salt". */
const beside = new Set(list("без з зі із в у для на without with in for"))

const frozen = phrases("заморожений", "морозиво", "frozen", "ice cream")

/** Names of several words that their food noun would get wrong. */
const fixed: readonly (readonly [PantryPlace, readonly (readonly string[])[]])[] = [
  [
    "spices",
    phrases(
      "чорний перець",
      "білий перець",
      "духм'яний перець",
      "запашний перець",
      "перець горошком",
      "лавровий лист",
      "мускатний горіх",
      "black pepper",
      "white pepper",
      "cayenne pepper",
      "bay leaf",
      "mustard seed"
    )
  ],
  ["fridge", phrases("зелена цибуля", "стручкова квасоля", "green onion", "spring onion", "green bean")],
  ["pantry", phrases("арахісове масло", "какао масло", "peanut butter", "cocoa butter", "garlic clove", "butter bean")]
]

/** Foods that are a spice once they are dried or ground, and fresh or a vegetable otherwise. */
const aromatics = list(
  "перець коріандр імбир часник кріп петрушка базилік м'ята зелень цибуля чилі гвоздика pepper coriander ginger garlic dill parsley basil mint herb onion chili clove curry mustard"
)
const driedOrGround = list("мелений сушений сухий ground dried powder")

/** What makes a food keep without cold, whatever it is made of. */
const keeping = list(
  "кокосовий сухий сушений консервований згущений в'ялений coconut dried dry canned condensed powdered"
)

/** The food nouns that name a place. What is not here is kept in the cupboard. */
const foods: readonly (readonly [PantryPlace, readonly string[]])[] = [
  [
    "pantry",
    list(
      "паста соус олія борошно крупа локшина макарони бульйон сік шоколад печиво чипси оцет пластівці сухарі хліб тунець сардини шпроти консерви paste sauce oil flour pasta noodle broth stock juice chocolate cookie biscuit cracker chips vinegar soup bread cake cereal powder jam tuna sardine"
    )
  ],
  [
    "spices",
    list(
      "сіль паприка куркума кориця орегано тим'ян чебрець розмарин ваніль ванілін гвоздика кмин зіра карі приправа спеція коріандр шафран хмелі-сунелі salt paprika turmeric cinnamon cumin oregano thyme rosemary nutmeg coriander saffron vanilla curry seasoning spice clove"
    )
  ],
  [
    "fridge",
    [
      // Dairy and eggs.
      ...list(
        "молоко вершки сметана йогурт кефір ряжанка сир сирок творог масло бринза моцарела пармезан фета яйця milk cream yogurt yoghurt kefir cheese butter buttermilk curd mozzarella parmesan feta ricotta mascarpone egg"
      ),
      // Meat and fish.
      ...list(
        "м'ясо курка свинина яловичина телятина індичка качка фарш філе стегно крило крильця грудка гомілка ребра печінка ковбаса сосиска сарделька шинка бекон сало meat chicken pork beef veal lamb turkey duck mince fillet thigh wing breast drumstick rib liver sausage ham bacon steak"
      ),
      ...list(
        "риба лосось форель скумбрія оселедець креветка кальмар мідії тріска хек минтай судак короп fish salmon trout mackerel herring shrimp prawn squid mussel cod"
      ),
      // Fresh vegetables and herbs.
      ...list(
        "помідор томат огірок морква капуста перець баклажан кабачок цукіні броколі салат шпинат редис редиска селера буряк гриб печериця рукола спаржа tomato cucumber carrot cabbage pepper eggplant aubergine zucchini courgette broccoli cauliflower lettuce salad spinach radish celery beetroot mushroom asparagus leek arugula"
      ),
      ...list("кріп петрушка кінза базилік зелень м'ята dill parsley cilantro basil mint herb"),
      // Bought to be kept cold.
      ...list("тофу хумус майонез гірчиця tofu hummus mayonnaise mustard")
    ]
  ]
]

const has = (words: readonly string[], food: string): boolean => words.some((word) => sameFoodWord(food, word))

const says = (words: readonly string[], all: readonly (readonly string[])[]): boolean =>
  all.some((phrase) => phrase.every((word) => has(words, word)))

const placeOfWord = (word: string): PantryPlace | undefined =>
  foods.find(([, nouns]) => nouns.some((noun) => sameFoodWord(noun, word)))?.[0]

/** The place of a name's food noun: the first one in Ukrainian, the last one in English. */
const placeOfFood = (words: readonly string[]): PantryPlace | undefined => {
  const inOrder = words.some((word) => /\p{Script=Cyrillic}/u.test(word)) ? words : [...words].reverse()
  return inOrder.map(placeOfWord).find((place) => place !== undefined)
}

/** Where a food with this name is usually kept; the cupboard when the name says nothing. */
export const usualPlace = (name: string): PantryPlace => {
  const all = wordsOf(name)
  const end = all.findIndex((word) => beside.has(word))
  const words = end > 0 ? all.slice(0, end) : all
  if (says(words, frozen)) {
    return "freezer"
  }
  const decided = fixed.find(([, named]) => says(words, named))
  if (decided !== undefined) {
    return decided[0]
  }
  // The spice "pepper" has no adjective to tell it by; "peppers" are the vegetable.
  if (words.length === 1 && words[0] === "pepper") {
    return "spices"
  }
  if (driedOrGround.some((word) => has(words, word)) && aromatics.some((food) => has(words, food))) {
    return "spices"
  }
  return keeping.some((word) => has(words, word)) ? "pantry" : (placeOfFood(words) ?? "pantry")
}

/**
 * The place to propose for a food: where the Pantry already keeps it, an item of exactly this name
 * first, or else its usual place.
 */
export const proposedPlace = (name: string, pantry: readonly PantryItem[]): PantryPlace => {
  const held = pantry.filter((item) => matchNames(name, item.name) === "same")
  const exact = held.find((item) => pantryNameKey(item.name) === pantryNameKey(name))
  return (exact ?? held[0])?.place ?? usualPlace(name)
}
