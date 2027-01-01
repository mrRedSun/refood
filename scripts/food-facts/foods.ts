/**
 * The reviewed list behind `packages/domain/src/foods.json`: which USDA FoodData Central food each
 * household food is, and the names it goes by in both languages. `build.ts` reads the figures from
 * USDA's files, so a change here is followed by running it again (docs/food-data.md).
 *
 * A pair is only right when the state agrees: raw against cooked, dry against boiled, with or without
 * skin. Names are separated by "|", and the first of each language is the one to show.
 */

/** A weight: grams written here, or the weight USDA states for a portion, named by its description. */
export type Weight = number | { readonly portion: string }

export interface Options {
  /** Grams in one piece of what is counted: an egg, an onion, a garlic clove, a slice of bread. */
  readonly piece?: Weight
  /** Grams in 1 ml, as a number or from a USDA portion of a cup (237 ml) or a tablespoon (15 ml). */
  readonly ml?: number | "cup" | "tbsp"
  /** Names that leave the variety open ("milk"), so the figures count as approximate. */
  readonly assumed?: string
  /** Bought dry and cooked in water, so a note saying it is cooked means another food. */
  readonly dry?: true
  /** The most grams of a line the name is believed in, for a name that means another food in bulk. */
  readonly atMost?: number
  /** So little energy in the amounts used that a line without an amount counts as nothing. */
  readonly negligible?: true
  /**
   * What of the weight is eaten, for a food sold with its bones: a share, or USDA's portion that a
   * pound ready to cook yields.
   */
  readonly edible?: Weight
}

export type Source =
  | { readonly kind: "usda"; readonly fdcId: number }
  | {
      readonly kind: "typical"
      /** kcal, protein, fat and carbohydrate in 100 g. */
      readonly per100g: readonly [number, number, number, number]
    }

export interface Listed extends Options {
  readonly id: string
  readonly source: Source
  readonly en: string
  readonly uk: string
}

const usda = (id: string, fdcId: number, en: string, uk: string, options: Options = {}): Listed => ({
  id,
  source: { kind: "usda", fdcId },
  en,
  uk,
  ...options
})

/**
 * A food USDA does not list, with the usual figures on the label of the Ukrainian product, written
 * here by hand.
 */
const typical = (
  id: string,
  per100g: readonly [number, number, number, number],
  en: string,
  uk: string,
  options: Options = {}
): Listed => ({ id, source: { kind: "typical", per100g }, en, uk, ...options })

const portion = (name: string): Weight => ({ portion: name })
const spice = { negligible: true } as const

const eggsAndDairy: readonly Listed[] = [
  usda("egg", 171287, "egg|chicken egg|whole egg", "яйце|куряче яйце|яйце куряче", {
    piece: portion("large"),
    ml: "cup"
  }),
  usda("egg-white", 172183, "egg white", "яєчний білок|білок яйця|білок яєчний|білок", { piece: portion("large") }),
  usda("egg-yolk", 172184, "egg yolk|yolk", "яєчний жовток|жовток яйця|жовток яєчний|жовток", {
    piece: portion("large")
  }),
  usda("quail-egg", 172191, "quail egg", "перепелине яйце|яйце перепелине", { piece: portion("egg") }),
  typical("milk-25", [52, 2.8, 2.5, 4.7], "milk 2.5%", "молоко 2.5%|коров'яче молоко 2.5%", {
    ml: 1.03,
    assumed: "молоко|коров'яче молоко"
  }),
  typical("milk-32", [60, 2.9, 3.2, 4.7], "milk 3.2%", "молоко 3.2%|коров'яче молоко 3.2%", { ml: 1.03 }),
  usda("milk-whole", 171265, "whole milk|full fat milk|milk 3.25%", "незбиране молоко|молоко незбиране", {
    ml: "cup",
    assumed: "milk|cow milk|cow's milk"
  }),
  usda("milk-1", 170872, "milk 1%|low fat milk", "молоко 1%", { ml: 1.03 }),
  usda("milk-2", 171267, "milk 2%|reduced fat milk", "молоко 2%", { ml: 1.03 }),
  usda("milk-skim", 169868, "skim milk|skimmed milk|fat free milk|nonfat milk", "знежирене молоко|молоко знежирене", {
    ml: 1.03
  }),
  usda("condensed-milk", 171275, "condensed milk|sweetened condensed milk", "згущене молоко|згущене молоко з цукром", {
    ml: "cup"
  }),
  usda("evaporated-milk", 172194, "evaporated milk", "концентроване молоко|згущене молоко без цукру", { ml: 1.07 }),
  usda("buttermilk", 170874, "buttermilk", "маслянка|пахта|сколотини", { ml: 1.03 }),
  typical("kefir-1", [40, 2.8, 1, 4], "kefir 1%", "кефір 1%", { ml: 1.03 }),
  typical("kefir-25", [53, 2.9, 2.5, 4], "kefir 2.5%|kefir", "кефір 2.5%", { ml: 1.03, assumed: "кефір" }),
  typical("kefir-32", [59, 2.9, 3.2, 4], "kefir 3.2%", "кефір 3.2%", { ml: 1.03 }),
  typical("ryazhanka", [67, 2.8, 4, 4.2], "ryazhanka|fermented baked milk", "ряжанка|ряжанка 4%", { ml: 1.03 }),
  usda(
    "yogurt",
    171284,
    "plain whole milk yogurt|plain yogurt|natural yogurt",
    "натуральний йогурт|йогурт натуральний",
    {
      ml: "cup",
      assumed: "yogurt|yoghurt|йогурт"
    }
  ),
  usda("greek-yogurt", 171304, "greek yogurt|plain greek yogurt", "грецький йогурт|йогурт грецький", {
    ml: 1.04,
    assumed: "greek yoghurt"
  }),
  typical("sour-cream-10", [115, 3, 10, 2.9], "sour cream 10%", "сметана 10%", { ml: 1.01 }),
  typical("sour-cream-15", [158, 2.6, 15, 3], "sour cream 15%", "сметана 15%", { ml: 1.01, assumed: "сметана" }),
  typical("sour-cream-20", [206, 2.8, 20, 3.2], "sour cream 20%", "сметана 20%", { ml: 1 }),
  usda("sour-cream", 171257, "sour cream|full fat sour cream", "жирна сметана", { ml: "cup" }),
  typical("cream-10", [119, 3, 10, 4.1], "cream 10%|single cream 10%", "вершки 10%", { ml: 1.01 }),
  typical("cream-20", [206, 2.8, 20, 3.7], "cream 20%", "вершки 20%", { ml: 1.01 }),
  usda("cream-half", 171255, "half and half", "вершки 11%", { ml: 1.02 }),
  typical("cream-33", [322, 2.3, 33, 3.4], "cream 33%", "вершки 33%|вершки 33-35%", { ml: 0.99 }),
  usda("cream-heavy", 170859, "heavy cream|heavy whipping cream|double cream|whipping cream", "жирні вершки", {
    ml: "cup"
  }),
  typical(
    "cottage-cheese-0",
    [79, 16.5, 0.2, 3],
    "cottage cheese 0%|quark 0%",
    "сир кисломолочний 0%|сир кисломолочний знежирений|знежирений сир|творог 0%"
  ),
  typical(
    "cottage-cheese-5",
    [121, 17.2, 5, 1.8],
    "cottage cheese 5%|quark 5%|tvorog 5%",
    "сир кисломолочний 5%|творог 5%",
    {
      assumed: "сир кисломолочний|творог|quark|tvorog|farmer cheese"
    }
  ),
  typical(
    "cottage-cheese-9",
    [159, 16.7, 9, 2],
    "cottage cheese 9%|quark 9%|tvorog 9%",
    "сир кисломолочний 9%|творог 9%"
  ),
  usda(
    "cottage-cheese-creamed",
    172179,
    "creamed cottage cheese",
    "зернистий сир|сир зернистий|домашній сир зернистий",
    {
      assumed: "cottage cheese"
    }
  ),
  usda("butter", 173410, "butter|unsalted butter|salted butter", "вершкове масло|масло вершкове|масло", { ml: "cup" }),
  typical("butter-72", [661, 0.8, 72.5, 1.3], "butter 72.5%", "масло вершкове 72.5%|вершкове масло 73%", { ml: 0.96 }),
  typical("butter-82", [748, 0.5, 82.5, 0.8], "butter 82%|butter 82.5%", "масло вершкове 82%|вершкове масло 82.5%", {
    ml: 0.96
  }),
  usda("cheddar", 170899, "cheddar|cheddar cheese", "чедер|сир чедер", { piece: portion("slice (3/4 oz)") }),
  usda("gouda", 171241, "gouda|gouda cheese", "гауда|сир гауда", {
    assumed: "hard cheese|cheese hard|твердий сир|сир твердий|напівтвердий сир|сир голландський|голландський сир"
  }),
  usda("edam", 173419, "edam|edam cheese", "едам|сир едам"),
  usda("swiss-cheese", 171251, "swiss cheese|emmental", "емменталь|сир емменталь|маасдам|сир маасдам"),
  usda("mozzarella", 170845, "mozzarella|mozzarella cheese", "моцарела|сир моцарела"),
  usda("parmesan", 170848, "parmesan|parmesan cheese|parmigiano reggiano|parmigiano", "пармезан|сир пармезан"),
  usda("feta", 173420, "feta|feta cheese", "фета|сир фета", { assumed: "brynza|bryndza|бринза|сир бринза" }),
  usda("cream-cheese", 173418, "cream cheese|philadelphia", "вершковий сир|крем сир|крем-сир|філадельфія", {
    ml: "cup"
  }),
  usda("ricotta", 170851, "ricotta|ricotta cheese", "рикота|сир рикота", { ml: "cup" }),
  typical("mascarpone", [429, 4.8, 44, 3.5], "mascarpone|mascarpone cheese", "маскарпоне|сир маскарпоне", { ml: 1 }),
  usda("blue-cheese", 172175, "blue cheese|gorgonzola", "блакитний сир|сир з блакитною пліснявою|горгонзола"),
  usda("brie", 172177, "brie|brie cheese", "брі|сир брі"),
  usda("goat-cheese", 173435, "goat cheese|soft goat cheese", "козиний сир|козячий сир"),
  usda("provolone", 170850, "provolone", "проволоне"),
  usda("ice-cream", 167575, "vanilla ice cream", "ванільне морозиво", { assumed: "ice cream|морозиво|пломбір" }),
  usda("mayonnaise", 171009, "mayonnaise|mayo", "майонез", { ml: "cup" })
]

const fats: readonly Listed[] = [
  usda(
    "sunflower-oil",
    171025,
    "sunflower oil|vegetable oil|oil|cooking oil|neutral oil",
    "соняшникова олія|олія|рослинна олія|олія для смаження|рафінована олія",
    {
      ml: "tbsp"
    }
  ),
  usda("olive-oil", 171413, "olive oil|extra virgin olive oil", "оливкова олія|олія оливкова|маслинова олія", {
    ml: "tbsp"
  }),
  usda("canola-oil", 172336, "canola oil|rapeseed oil", "ріпакова олія|олія ріпакова", { ml: 0.92 }),
  usda("sesame-oil", 171016, "sesame oil|toasted sesame oil", "кунжутна олія|олія кунжутна", { ml: 0.92 }),
  usda("coconut-oil", 171412, "coconut oil", "кокосова олія|олія кокосова|кокосове масло", { ml: 0.92 }),
  usda("corn-oil", 171029, "corn oil", "кукурудзяна олія|олія кукурудзяна", { ml: 0.92 }),
  usda("flaxseed-oil", 167702, "flaxseed oil|linseed oil", "лляна олія|олія лляна", { ml: 0.92 }),
  usda("lard", 171401, "lard|rendered lard", "смалець|топлений свинячий жир", { ml: 0.92 }),
  usda("pork-backfat", 167811, "pork fat|fatback|salo", "сало|свиняче сало|несолоне сало|солоне сало"),
  usda("margarine", 172346, "margarine", "маргарин", { ml: 0.96 }),
  typical("ghee", [892, 0, 99, 0], "ghee|clarified butter", "топлене масло|масло топлене|гхі", { ml: 0.91 })
]

const meat: readonly Listed[] = [
  usda(
    "chicken-breast",
    171077,
    "chicken breast|chicken breast fillet|chicken fillet|boneless skinless chicken breast|skinless chicken breast",
    "куряче філе|куряча грудка|куряче філе грудки|філе курки|грудка курки|філе курячої грудки|курячі грудки",
    {
      piece: portion("piece")
    }
  ),
  usda("chicken-thigh", 172385, "chicken thigh|bone-in chicken thigh", "куряче стегно|курячі стегна|стегно куряче", {
    piece: portion("thigh with skin"),
    edible: 0.8
  }),
  usda(
    "chicken-thigh-fillet",
    173627,
    "boneless chicken thigh|boneless skinless chicken thigh|skinless chicken thigh|chicken thigh fillet",
    "філе курячого стегна|куряче філе стегна|філе стегна курки|філе стегна куряче",
    {
      piece: 110
    }
  ),
  usda("chicken-drumstick", 172373, "chicken drumstick|drumstick", "куряча гомілка|курячі гомілки|гомілка куряча", {
    piece: portion("drumstick with skin"),
    edible: 0.66
  }),
  usda(
    "chicken-leg",
    172378,
    "chicken leg|chicken leg quarter",
    "куряча ніжка|курячі ніжки|куряче стегенце|курячі окости",
    {
      piece: 260,
      edible: 0.72
    }
  ),
  usda("chicken-wing", 172390, "chicken wing", "куряче крило|курячі крильця|крильця курячі|курячі крила", {
    piece: 90,
    edible: 0.52
  }),
  usda("chicken-whole", 171447, "whole chicken", "ціла курка|курка ціла|тушка курки", {
    assumed: "chicken|курка|курятина|куряче м'ясо|м'ясо курки",
    edible: portion("unit (yield from 1 lb ready-to-cook")
  }),
  usda("chicken-mince", 171116, "ground chicken|chicken mince|minced chicken", "курячий фарш|фарш курячий"),
  usda("chicken-liver", 171060, "chicken liver|chicken livers", "куряча печінка|печінка куряча"),
  usda("chicken-hearts", 171458, "chicken hearts", "курячі серця|курячі сердечка|серця курячі"),
  usda("chicken-gizzards", 171456, "chicken gizzards", "курячі шлунки|шлунки курячі|курячі шлуночки"),
  usda(
    "turkey-breast",
    171098,
    "turkey breast|turkey fillet|turkey breast fillet",
    "філе індички|індиче філе|грудка індички|філе індика"
  ),
  usda("turkey-mince", 171505, "ground turkey|turkey mince|minced turkey", "фарш з індички|індичий фарш|фарш індичий"),
  usda("duck", 172408, "duck|whole duck", "качка|качине м'ясо", {
    edible: portion("unit (yield from 1 lb ready-to-cook")
  }),
  usda("goose", 174470, "goose", "гуска|гусятина", {
    edible: portion("unit (yield from 1 lb ready-to-cook")
  }),
  usda("rabbit", 172521, "rabbit", "кролик|кролятина|м'ясо кролика", { edible: 0.72 }),
  usda("pork-shoulder", 167843, "pork shoulder", "свиняча лопатка|лопатка свиняча", {
    assumed: "pork|свинина|свиняче м'ясо"
  }),
  usda("pork-loin", 167818, "pork loin|pork chop", "свиняча корейка|корейка свиняча", {
    assumed: "свиняча відбивна"
  }),
  typical(
    "pork-neck",
    [267, 16, 22.5, 0],
    "pork neck|pork collar|pork shoulder butt",
    "свиняча шия|свиняча шийка|свинячий ошийок|ошийок"
  ),
  usda("pork-tenderloin", 168312, "pork tenderloin|pork fillet", "свиняча вирізка|вирізка свиняча"),
  usda("pork-belly", 167812, "pork belly", "свиняча грудинка|грудинка свиняча|свинячий підчеревок|підчеревок"),
  usda("pork-ribs", 167853, "pork ribs|ribs pork", "свинячі ребра|свинячі реберця|реберця свинячі|ребра свинячі", {
    edible: 0.7
  }),
  usda("pork-mince", 167902, "ground pork|pork mince|minced pork", "свинячий фарш|фарш свинячий|фарш зі свинини"),
  typical(
    "mixed-mince",
    [240, 17, 19, 0],
    "ground pork and beef|mixed mince",
    "свинячо-яловичий фарш|фарш свинячо-яловичий|фарш свинина-яловичина",
    {
      assumed: "змішаний фарш|фарш змішаний"
    }
  ),
  usda("beef", 171206, "stewing beef|beef for stew", "яловичина для тушкування"),
  // Beef of no named cut, between the lean stewing cuts and the fatty ones.
  typical("beef-any", [187, 18.9, 12.4, 0], "beef of any cut", "яловичина будь-яка", {
    assumed: "beef|beef chuck|яловичина|яловича лопатка|м'ясо яловичини|телятина|veal"
  }),
  usda(
    "beef-tenderloin",
    171803,
    "beef tenderloin|beef fillet",
    "яловича вирізка|вирізка яловича|вирізка з яловичини|теляча вирізка"
  ),
  usda("beef-brisket", 168664, "beef brisket", "яловича грудинка|грудинка яловича"),
  usda("beef-shank", 169441, "beef shank", "яловича гомілка|яловича голяшка|голяшка яловича", { edible: 0.6 }),
  usda("beef-mince", 171796, "ground beef 15% fat|beef mince 15% fat", "яловичий фарш 15%", {
    assumed: "ground beef|beef mince|minced beef|яловичий фарш|фарш яловичий|фарш з яловичини|телячий фарш"
  }),
  usda("beef-liver", 169451, "beef liver", "яловича печінка|печінка яловича|теляча печінка"),
  usda("lamb", 174370, "ground lamb|lamb mince", "фарш з баранини|баранячий фарш", {
    assumed: "lamb|баранина|ягнятина"
  }),
  usda("bacon", 168277, "bacon|bacon rashers|streaky bacon", "бекон", { piece: 25 }),
  usda("ham", 173864, "ham|sliced ham", "шинка|ветчина"),
  typical(
    "doktorska",
    [257, 12.8, 22.2, 1.5],
    "doktorska sausage|boiled sausage",
    "лікарська ковбаса|ковбаса лікарська|варена ковбаса|ковбаса варена"
  ),
  usda("salami", 174603, "salami", "салямі", { assumed: "копчена ковбаса|ковбаса копчена|сирокопчена ковбаса" }),
  typical("frankfurters", [262, 11, 23.5, 1.6], "frankfurter|hot dog sausage", "сосиски", {
    piece: 50,
    assumed: "sausages"
  }),
  usda("chorizo", 173859, "chorizo", "чорізо")
]

const fish: readonly Listed[] = [
  usda("salmon", 175167, "salmon|salmon fillet|atlantic salmon", "лосось|філе лосося|сьомга|філе сьомги"),
  usda("pink-salmon", 175138, "pink salmon|pink salmon fillet", "горбуша|філе горбуші"),
  usda("trout", 173717, "trout|trout fillet", "форель|філе форелі"),
  usda("cod", 171955, "cod|cod fillet", "тріска|філе тріски"),
  usda("pollock", 173725, "pollock|alaska pollock", "минтай|філе минтая"),
  typical("hake", [86, 16.6, 2.2, 0], "hake|hake fillet", "хек|філе хека"),
  typical("zander", [84, 18.4, 1.1, 0], "zander|pike perch", "судак|філе судака"),
  usda("carp", 171952, "carp", "короп|філе коропа"),
  usda("mackerel", 175119, "mackerel", "скумбрія|філе скумбрії"),
  usda("herring", 175116, "herring|herring fillet", "свіжий оселедець"),
  typical(
    "salted-herring",
    [217, 19.8, 15.4, 0],
    "salted herring",
    "солоний оселедець|оселедець слабосолений|філе оселедця",
    {
      assumed: "оселедець"
    }
  ),
  usda(
    "canned-tuna",
    175158,
    "tuna in water|canned tuna in water|tuna canned in water",
    "тунець у власному соку|тунець в власному соку|тунець консервований у власному соку",
    {
      assumed: "canned tuna|tuna|тунець|консервований тунець|тунець консервований"
    }
  ),
  usda("tuna-oil", 173708, "tuna in oil|canned tuna in oil", "тунець в олії|тунець у олії"),
  usda("sardines", 175139, "sardines in oil|canned sardines", "сардини в олії|консервовані сардини"),
  usda("anchovies", 174183, "anchovies|anchovy", "анчоуси|анчоус", { piece: 4 }),
  usda("red-caviar", 174188, "red caviar|caviar", "червона ікра|ікра червона|ікра лососева"),
  usda("shrimp", 175179, "shrimp|prawns|king prawns|peeled shrimp", "креветки|королівські креветки|тигрові креветки"),
  usda("squid", 174223, "squid|calamari", "кальмари|кальмар"),
  usda("mussels", 174216, "mussels", "мідії|м'ясо мідій"),
  usda("octopus", 174218, "octopus", "восьминіг|восьминоги"),
  usda("crab-sticks", 174203, "crab sticks|imitation crab|surimi", "крабові палички|палички крабові", { piece: 17 })
]

const vegetables: readonly Listed[] = [
  usda(
    "onion",
    170000,
    "onion|yellow onion|white onion|brown onion",
    "цибуля|ріпчаста цибуля|цибуля ріпчаста|біла цибуля",
    {
      piece: portion("medium")
    }
  ),
  usda("red-onion", 170000, "red onion", "червона цибуля|цибуля червона|синя цибуля|цибуля синя|кримська цибуля", {
    piece: portion("medium")
  }),
  usda("spring-onion", 170005, "spring onion|green onion|scallion", "зелена цибуля|цибуля зелена|молода цибуля", {
    piece: portion("medium")
  }),
  usda("shallot", 170499, "shallot", "шалот|цибуля шалот", { piece: 30 }),
  usda("leek", 169246, "leek", "порей|цибуля порей|цибуля-порей", { piece: portion("leek") }),
  usda(
    "garlic",
    169230,
    "garlic|garlic clove|clove of garlic|cloves of garlic",
    "часник|зубчик часнику|зубчики часнику",
    {
      piece: portion("clove")
    }
  ),
  usda("carrot", 170393, "carrot", "морква|морквина", { piece: 80 }),
  usda("potato", 170026, "potato", "картопля|картоплина|молода картопля", { piece: 130 }),
  usda("sweet-potato", 168482, "sweet potato", "батат|солодка картопля", { piece: portion("sweetpotato") }),
  usda("tomato", 170457, "tomato", "помідор|томат", { piece: portion("medium whole") }),
  usda("cherry-tomato", 170457, "cherry tomatoes", "помідори чері|чері|томати чері|помідорки чері", {
    piece: portion("cherry")
  }),
  usda(
    "canned-tomatoes",
    170051,
    "canned tomatoes|tinned tomatoes|diced canned tomatoes",
    "консервовані помідори|помідори консервовані|консервовані томати|томати у власному соку|помідори у власному соку",
    {
      ml: 1.02
    }
  ),
  usda("passata", 170054, "passata|tomato puree|tomato sauce", "томатне пюре|пасата|томатний соус", { ml: "cup" }),
  usda("tomato-paste", 170459, "tomato paste", "томатна паста|паста томатна", { ml: "cup" }),
  usda("sun-dried-tomatoes", 169384, "sun-dried tomatoes in oil", "в'ялені томати в олії|в'ялені помідори в олії", {
    assumed: "sun-dried tomatoes|в'ялені томати|в'ялені помідори"
  }),
  usda("cucumber", 168409, "cucumber", "огірок|свіжий огірок", { piece: 150 }),
  usda(
    "pickled-cucumber",
    168558,
    "pickled cucumber|dill pickle|gherkin",
    "солоний огірок|огірок солоний|квашений огірок|маринований огірок|мариновані огірки|корнішони",
    {
      piece: 60
    }
  ),
  usda(
    "bell-pepper",
    170108,
    "bell pepper|sweet pepper|red bell pepper|red pepper sweet",
    "болгарський перець|перець болгарський|солодкий перець|перець солодкий|червоний болгарський перець",
    {
      piece: portion("medium")
    }
  ),
  usda("green-pepper", 170427, "green bell pepper|green pepper", "зелений болгарський перець|зелений солодкий перець", {
    piece: portion("medium")
  }),
  usda(
    "chili",
    170106,
    "chili pepper|chili|red chili",
    "перець чилі|чилі|гострий перець|перець гострий|стручковий перець",
    {
      piece: 15,
      ...spice
    }
  ),
  usda("zucchini", 169291, "zucchini|courgette", "кабачок|цукіні", { piece: portion("medium") }),
  usda("eggplant", 169228, "eggplant|aubergine", "баклажан|синенькі", { piece: 300 }),
  usda("pumpkin", 168448, "pumpkin", "гарбуз|м'якоть гарбуза"),
  usda("butternut", 169295, "butternut squash", "мускатний гарбуз|гарбуз мускатний"),
  usda("cabbage", 169975, "cabbage|white cabbage", "капуста|білокачанна капуста|капуста білокачанна|молода капуста"),
  usda("red-cabbage", 169977, "red cabbage", "червона капуста|капуста червона|червонокачанна капуста"),
  usda("napa-cabbage", 169979, "chinese cabbage|napa cabbage", "пекінська капуста|капуста пекінська|пекінка"),
  usda("sauerkraut", 169279, "sauerkraut", "квашена капуста|капуста квашена|кисла капуста"),
  usda("cauliflower", 169986, "cauliflower", "цвітна капуста|капуста цвітна"),
  usda("broccoli", 170379, "broccoli", "броколі|капуста броколі"),
  usda("brussels-sprouts", 170383, "brussels sprouts", "брюссельська капуста|капуста брюссельська"),
  usda("kohlrabi", 168424, "kohlrabi", "кольрабі"),
  usda("beetroot", 169145, "beetroot|beet", "буряк|столовий буряк", { piece: 200 }),
  usda("radish", 169276, "radish", "редиска|редис", { piece: 10 }),
  usda("daikon", 168451, "daikon", "дайкон|редька дайкон"),
  usda("turnip", 170465, "turnip", "ріпа"),
  usda(
    "celery",
    169988,
    "celery|celery stalk|stalk of celery",
    "селера стеблова|стебло селери|черешкова селера|селера черешкова",
    {
      piece: portion("stalk, medium")
    }
  ),
  usda("celeriac", 170400, "celeriac|celery root", "корінь селери|селера коренева"),
  usda("parsnip", 170417, "parsnip", "пастернак|корінь пастернаку", { piece: 120 }),
  usda("parsley-root", 170417, "parsley root", "корінь петрушки|петрушка корінь"),
  usda("spinach", 168462, "spinach|baby spinach", "шпинат|молодий шпинат"),
  usda("sorrel", 170076, "sorrel", "щавель"),
  usda(
    "lettuce",
    169249,
    "lettuce|lettuce leaves|salad leaves",
    "листя салату|салат листовий|зелений салат листя",
    spice
  ),
  usda("iceberg", 169248, "iceberg lettuce", "салат айсберг|айсберг"),
  usda("romaine", 169247, "romaine lettuce|cos lettuce", "салат ромен|ромен"),
  usda("arugula", 169387, "arugula|rocket", "рукола|руккола", spice),
  usda("kale", 168421, "kale", "кейл|капуста кейл"),
  usda("parsley", 170416, "parsley", "петрушка|зелень петрушки", spice),
  usda("dill", 172233, "dill", "кріп|зелень кропу", spice),
  usda("cilantro", 169997, "cilantro|fresh coriander|coriander leaves", "кінза|зелень кінзи", spice),
  usda("basil", 172232, "basil|basil leaves", "базилік|листя базиліку|свіжий базилік", spice),
  usda("mint", 173475, "mint|mint leaves", "м'ята|листя м'яти", spice),
  usda("chives", 169994, "chives", "шніт-цибуля|цибуля шніт", spice),
  typical("greens", [35, 3, 0.6, 4], "fresh herbs|herbs", "зелень|свіжа зелень", spice),
  usda("ginger", 169231, "ginger|ginger root", "імбир|корінь імбиру|свіжий імбир", spice),
  usda("mushrooms", 169251, "champignons|button mushrooms|white mushrooms", "печериці|шампіньйони", {
    piece: portion("medium"),
    assumed: "mushrooms"
  }),
  usda("oyster-mushrooms", 168580, "oyster mushrooms", "гливи"),
  usda("chanterelles", 168422, "chanterelles", "лисички"),
  typical("porcini", [34, 3.7, 1.7, 1.1], "porcini|porcini mushrooms", "білі гриби|свіжі білі гриби"),
  usda(
    "sweetcorn",
    169214,
    "canned corn|canned sweetcorn|sweet corn canned",
    "консервована кукурудза|кукурудза консервована",
    {
      assumed: "corn|sweetcorn|кукурудза"
    }
  ),
  usda("green-peas", 170016, "frozen peas|frozen green peas", "заморожений горошок|заморожений зелений горошок", {
    assumed: "green peas|peas|зелений горошок|горошок зелений"
  }),
  usda(
    "canned-peas",
    170013,
    "canned peas|canned green peas",
    "консервований горошок|горошок консервований|консервований зелений горошок"
  ),
  usda(
    "green-beans",
    169961,
    "green beans|string beans",
    "стручкова квасоля|квасоля стручкова|спаржева квасоля|зелена квасоля"
  ),
  usda("asparagus", 168389, "asparagus", "спаржа"),
  usda("artichoke", 169205, "artichoke", "артишок"),
  usda("avocado", 171705, "avocado", "авокадо", { piece: 150 }),
  usda("black-olives", 169094, "black olives|ripe olives", "маслини|чорні оливки", { piece: portion("large") }),
  usda("green-olives", 169096, "green olives|olives", "зелені оливки|оливки", { piece: 4 }),
  usda("capers", 172238, "capers", "каперси", spice)
]

const fruitAndNuts: readonly Listed[] = [
  usda("apple", 171688, "apple", "яблуко|зелене яблуко|кисле яблуко", { piece: portion("medium") }),
  usda("pear", 169118, "pear", "груша", { piece: portion("medium") }),
  usda("banana", 173944, "banana|ripe banana", "банан|стиглий банан", { piece: portion("medium") }),
  usda("orange", 169097, "orange", "апельсин", { piece: portion("fruit") }),
  usda("tangerine", 169105, "tangerine|mandarin|clementine", "мандарин", { piece: portion("medium") }),
  usda("grapefruit", 174677, "grapefruit", "грейпфрут", { piece: 240 }),
  usda("lemon", 167746, "lemon", "лимон", { piece: portion("fruit (2-3/8") }),
  usda("lime", 168155, "lime", "лайм", { piece: portion("fruit") }),
  usda("lemon-juice", 167747, "lemon juice|juice of lemon", "лимонний сік|сік лимона|сік лимонний", { ml: "cup" }),
  usda("lime-juice", 168156, "lime juice", "сік лайма|лаймовий сік", { ml: 1.03 }),
  usda("lemon-zest", 167749, "lemon zest|lemon peel", "лимонна цедра|цедра лимона|цедра лимонна", spice),
  usda("orange-zest", 169103, "orange zest|orange peel", "апельсинова цедра|цедра апельсина", spice),
  usda("orange-juice", 169098, "orange juice", "апельсиновий сік|сік апельсиновий", { ml: "cup" }),
  usda("apple-juice", 173933, "apple juice", "яблучний сік|сік яблучний", { ml: 1.04 }),
  usda("tomato-juice", 170545, "tomato juice", "томатний сік|сік томатний", { ml: 1.03 }),
  usda("strawberries", 167762, "strawberries|strawberry", "полуниця|суниця"),
  usda("raspberries", 167755, "raspberries|raspberry", "малина"),
  usda("blueberries", 171711, "blueberries|blueberry", "чорниця|лохина"),
  usda("blackberries", 173946, "blackberries", "ожина"),
  usda("black-currants", 173963, "black currants|blackcurrants", "чорна смородина|смородина чорна"),
  usda("red-currants", 173964, "red currants|redcurrants", "червона смородина|порічки"),
  usda("sour-cherries", 173954, "sour cherries|sour cherry", "вишня"),
  usda("sweet-cherries", 171719, "cherries|sweet cherries", "черешня"),
  usda("cranberries", 171722, "cranberries", "журавлина"),
  usda("plum", 169949, "plum", "слива", { piece: portion("fruit") }),
  usda("apricot", 171697, "apricot", "абрикос", { piece: portion("apricot") }),
  usda("peach", 169928, "peach", "персик", { piece: portion("medium") }),
  usda("grapes", 174683, "grapes", "виноград"),
  usda("watermelon", 167765, "watermelon", "кавун"),
  usda("melon", 169092, "melon|cantaloupe", "диня"),
  usda("kiwi", 168153, "kiwi|kiwifruit", "ківі", { piece: portion("fruit") }),
  usda("pineapple", 169124, "pineapple", "ананас"),
  usda(
    "canned-pineapple",
    167767,
    "canned pineapple",
    "консервований ананас|ананас консервований|консервовані ананаси"
  ),
  usda("mango", 169910, "mango", "манго", { piece: 330 }),
  usda("pomegranate", 169134, "pomegranate|pomegranate seeds", "гранат|зерна граната", { piece: 280 }),
  usda("persimmon", 169941, "persimmon", "хурма", { piece: portion("fruit") }),
  usda("raisins", 168165, "raisins", "родзинки|ізюм"),
  usda("dried-apricots", 173941, "dried apricots", "курага|сушені абрикоси"),
  usda("prunes", 168162, "prunes|dried plums", "чорнослив"),
  usda("dates", 168191, "dates|medjool dates", "фініки", { piece: 18 }),
  usda("dried-figs", 174665, "dried figs", "інжир сушений|сушений інжир"),
  usda("walnuts", 170187, "walnuts|walnut", "волоські горіхи|горіхи волоські|грецькі горіхи"),
  usda("almonds", 170567, "almonds|almond", "мигдаль"),
  usda("hazelnuts", 170581, "hazelnuts|hazelnut", "фундук|ліщинні горіхи"),
  usda("peanuts", 172430, "peanuts|peanut", "арахіс"),
  usda("cashews", 170162, "cashews|cashew nuts|cashew", "кеш'ю|горіхи кеш'ю"),
  usda("pistachios", 170184, "pistachios", "фісташки"),
  usda("pine-nuts", 170591, "pine nuts", "кедрові горіхи|горіхи кедрові"),
  usda("pumpkin-seeds", 170556, "pumpkin seeds", "гарбузове насіння|насіння гарбуза"),
  usda("sunflower-seeds", 170562, "sunflower seeds", "соняшникове насіння|насіння соняшника|очищене насіння соняшника"),
  usda("sesame", 170150, "sesame seeds|sesame", "кунжут|насіння кунжуту"),
  usda("flaxseed", 169414, "flaxseed|linseed|flax seeds", "насіння льону|лляне насіння"),
  usda("chia", 170554, "chia seeds|chia", "насіння чіа|чіа"),
  usda("poppy-seeds", 171330, "poppy seeds", "мак|насіння маку"),
  usda("coconut-flakes", 170170, "desiccated coconut|unsweetened coconut flakes", "кокосова стружка|стружка кокосова"),
  usda("coconut-milk", 170173, "coconut milk", "кокосове молоко|молоко кокосове", { ml: "cup" }),
  usda("peanut-butter", 174266, "peanut butter", "арахісова паста|паста арахісова|арахісове масло", { ml: "cup" }),
  usda("tahini", 170189, "tahini|sesame paste", "тахіні|кунжутна паста", { ml: 1.02 })
]

const grainsAndBread: readonly Listed[] = [
  usda(
    "flour",
    169761,
    "flour|wheat flour|all-purpose flour|plain flour",
    "борошно|пшеничне борошно|борошно пшеничне|борошно вищого ґатунку",
    {
      ml: "cup"
    }
  ),
  usda("wholemeal-flour", 168893, "whole wheat flour|wholemeal flour", "цільнозернове борошно|борошно цільнозернове", {
    ml: 0.53
  }),
  usda("rye-flour", 168886, "rye flour", "житнє борошно|борошно житнє", { ml: 0.47 }),
  usda("corn-flour", 170290, "corn flour|maize flour", "кукурудзяне борошно|борошно кукурудзяне", { ml: 0.51 }),
  usda("buckwheat-flour", 170687, "buckwheat flour", "гречане борошно|борошно гречане"),
  usda("rice-flour", 169714, "rice flour", "рисове борошно|борошно рисове"),
  usda(
    "oats",
    173904,
    "oats|rolled oats|oat flakes|porridge oats",
    "вівсяні пластівці|пластівці вівсяні|вівсянка|геркулес",
    {
      ml: "cup",
      dry: true
    }
  ),
  usda("oat-bran", 168872, "oat bran", "вівсяні висівки|висівки вівсяні"),
  usda("semolina", 168933, "semolina", "манна крупа|манка", { ml: 0.7, dry: true }),
  usda(
    "buckwheat",
    170685,
    "dry buckwheat|raw buckwheat|buckwheat groats dry",
    "гречка суха|суха гречка|гречана крупа",
    {
      dry: true,
      ml: "cup",
      assumed: "buckwheat|buckwheat groats|гречка|гречана каша крупа"
    }
  ),
  usda("buckwheat-cooked", 170686, "cooked buckwheat", "варена гречка|відварна гречка|готова гречка|гречана каша"),
  usda("rice", 169756, "dry rice|raw rice|uncooked rice", "рис сухий|сухий рис|сирий рис", {
    dry: true,
    ml: "cup",
    assumed:
      "rice|white rice|long grain rice|basmati rice|basmati|jasmine rice|arborio rice|arborio|sushi rice|round rice|рис|білий рис|довгозернистий рис|рис довгозернистий|круглозернистий рис|рис круглозернистий|рис басматі|басматі|рис жасмин|рис арборіо|арборіо|рис для суші|пропарений рис|рис пропарений"
  }),
  usda(
    "rice-cooked",
    168878,
    "cooked rice|boiled rice|cooked white rice",
    "варений рис|відварний рис|готовий рис|рис відварний|рис варений"
  ),
  usda("brown-rice", 169703, "brown rice|dry brown rice", "бурий рис|рис бурий|коричневий рис", {
    dry: true,
    ml: 0.78
  }),
  usda("millet", 169702, "millet", "пшоно|пшоняна крупа", { dry: true, ml: 0.85 }),
  usda("pearl-barley", 170284, "pearl barley", "перлова крупа|перловка", { dry: true, ml: 0.85 }),
  typical("barley-groats", [320, 10.4, 1.3, 66], "barley groats", "ячна крупа|ячнева крупа", { dry: true }),
  typical("wheat-groats", [342, 11.5, 1.3, 69], "wheat groats", "пшенична крупа", { dry: true }),
  typical("corn-grits", [362, 8.1, 3.6, 77], "corn grits|polenta", "кукурудзяна крупа|полента", {
    dry: true,
    ml: 0.72
  }),
  usda("bulgur", 170688, "bulgur", "булгур", { dry: true, ml: 0.6 }),
  usda("couscous", 169699, "couscous", "кускус", { dry: true, ml: 0.73 }),
  usda("quinoa", 168874, "quinoa", "кіноа", { dry: true, ml: 0.72 }),
  usda("pasta", 169736, "dry pasta|dried pasta", "сухі макарони|макарони сухі", {
    dry: true,
    assumed:
      "pasta|macaroni|spaghetti|penne|fusilli|farfalle|tagliatelle|linguine|fettuccine|lasagna sheets|lasagne sheets|макарони|паста|спагеті|пенне|фузілі|фарфале|тальятеле|лінгвіні|фетучіні|вермішель|ріжки|листи лазаньї|листи для лазаньї"
  }),
  usda(
    "pasta-cooked",
    169737,
    "cooked pasta|cooked spaghetti|boiled pasta",
    "варені макарони|відварені макарони|відварні макарони|готова паста|варені спагеті"
  ),
  typical(
    "fresh-pasta",
    [288, 11.5, 2.5, 55],
    "fresh pasta|homemade pasta",
    "свіжа паста|домашня локшина|домашня паста"
  ),
  usda("egg-noodles", 169731, "egg noodles", "яєчна локшина|локшина яєчна", { dry: true, assumed: "noodles|локшина" }),
  usda("rice-noodles", 169742, "rice noodles", "рисова локшина|локшина рисова", { dry: true }),
  usda("glass-noodles", 174258, "glass noodles|cellophane noodles", "фунчоза|крохмальна локшина", { dry: true }),
  usda(
    "lentils",
    172420,
    "dry lentils|lentils|green lentils|brown lentils",
    "сочевиця|суха сочевиця|зелена сочевиця|коричнева сочевиця",
    {
      dry: true,
      ml: 0.81
    }
  ),
  usda("red-lentils", 174284, "red lentils", "червона сочевиця|сочевиця червона", { dry: true, ml: 0.81 }),
  usda("lentils-cooked", 172421, "cooked lentils", "варена сочевиця|відварна сочевиця"),
  usda("chickpeas", 173756, "dry chickpeas|dried chickpeas", "сухий нут|нут сухий", {
    dry: true
  }),
  usda(
    "chickpeas-canned",
    173800,
    "canned chickpeas|cooked chickpeas",
    "консервований нут|нут консервований|варений нут|відварний нут"
  ),
  usda("beans", 175202, "dry beans|dried white beans|dried beans", "суха квасоля|квасоля суха", {
    dry: true
  }),
  usda("kidney-beans", 173744, "dried kidney beans", "суха червона квасоля", {
    dry: true
  }),
  usda(
    "beans-canned",
    175204,
    "canned white beans|canned beans",
    "консервована квасоля|квасоля консервована|консервована біла квасоля"
  ),
  usda(
    "kidney-beans-canned",
    174285,
    "canned kidney beans|canned red beans",
    "консервована червона квасоля|червона квасоля консервована"
  ),
  usda("split-peas", 172428, "split peas|dried peas", "горох|сухий горох|колотий горох|горох колотий", {
    dry: true,
    ml: 0.85
  }),
  usda("soybeans", 174270, "soybeans|dry soybeans", "соя|соєві боби", { dry: true }),
  usda("tofu", 172475, "tofu|firm tofu", "тофу|сир тофу"),
  usda(
    "white-bread",
    172675,
    "bread|white bread|slice of bread|bread slice",
    "хліб|білий хліб|пшеничний хліб|скибка хліба|скибочки хліба",
    {
      piece: 30
    }
  ),
  usda(
    "wholemeal-bread",
    172688,
    "whole wheat bread|wholemeal bread|wholegrain bread",
    "цільнозерновий хліб|хліб цільнозерновий",
    {
      piece: portion("slice")
    }
  ),
  usda("rye-bread", 172684, "rye bread", "житній хліб|хліб житній|чорний хліб|бородинський хліб", { piece: 30 }),
  usda("baguette", 172675, "baguette|french bread|ciabatta", "багет|французький багет|чіабата|батон"),
  usda(
    "burger-bun",
    172796,
    "burger bun|hamburger bun|hot dog bun",
    "булочка для бургера|булочки для бургерів|булочка для хот-дога",
    {
      piece: portion("roll")
    }
  ),
  usda("pita", 174915, "pita|pita bread", "піта", { piece: portion("pita, large") }),
  usda("tortilla", 167535, "tortilla|flour tortilla|wheat tortilla", "тортилья|пшенична тортилья", {
    piece: portion("tortilla")
  }),
  usda("corn-tortilla", 175036, "corn tortilla", "кукурудзяна тортилья", { piece: portion("tortilla") }),
  typical("lavash", [275, 9, 1.2, 56], "lavash", "лаваш|тонкий лаваш|вірменський лаваш", { piece: 100 }),
  usda(
    "breadcrumbs",
    174928,
    "breadcrumbs|bread crumbs",
    "панірувальні сухарі|сухарі панірувальні|панірувальні крихти",
    {
      ml: "cup"
    }
  ),
  usda("puff-pastry", 172790, "puff pastry", "листкове тісто|тісто листкове|листкове бездріжджове тісто"),
  usda("phyllo", 172791, "phyllo|filo pastry|phyllo dough", "тісто філо|філо", { piece: portion("sheet") }),
  usda("cornstarch", 169698, "cornstarch|corn starch", "кукурудзяний крохмаль|крохмаль кукурудзяний", {
    ml: "cup",
    assumed: "starch"
  }),
  typical(
    "potato-starch",
    [343, 0.1, 0, 85],
    "potato starch",
    "картопляний крохмаль|крохмаль картопляний|картопляне борошно",
    {
      assumed: "крохмаль"
    }
  )
]

const pantry: readonly Listed[] = [
  usda(
    "sugar",
    169655,
    "sugar|white sugar|granulated sugar|caster sugar",
    "цукор|білий цукор|цукор білий|цукровий пісок",
    {
      ml: "cup"
    }
  ),
  usda("brown-sugar", 168833, "brown sugar|cane sugar", "коричневий цукор|цукор коричневий|тростинний цукор", {
    ml: 0.93
  }),
  usda("icing-sugar", 169656, "powdered sugar|icing sugar|confectioners sugar", "цукрова пудра|пудра цукрова", {
    ml: 0.51
  }),
  usda("honey", 169640, "honey", "мед", { ml: "cup" }),
  usda("maple-syrup", 169661, "maple syrup", "кленовий сироп|сироп кленовий", { ml: "cup" }),
  usda("jam", 169641, "jam|preserves", "джем|варення|повидло|конфітюр", { ml: 1.35 }),
  usda("cocoa", 169593, "cocoa|cocoa powder", "какао|какао порошок|какао-порошок", { ml: "cup" }),
  usda("dark-chocolate", 170273, "dark chocolate", "чорний шоколад|шоколад чорний|темний шоколад"),
  usda("milk-chocolate", 167587, "milk chocolate", "молочний шоколад|шоколад молочний", {
    assumed: "chocolate|шоколад"
  }),
  usda("white-chocolate", 167571, "white chocolate", "білий шоколад|шоколад білий"),
  usda("dry-yeast", 175043, "dry yeast|instant yeast|active dry yeast|yeast", "сухі дріжджі|дріжджі сухі", {
    ml: 0.8,
    assumed: "дріжджі"
  }),
  usda("fresh-yeast", 175042, "fresh yeast|compressed yeast", "свіжі дріжджі|живі дріжджі|пресовані дріжджі"),
  usda("baking-powder", 172803, "baking powder", "розпушувач|пекарський порошок", { ml: 0.9, negligible: true }),
  usda("baking-soda", 175040, "baking soda|bicarbonate of soda", "сода|харчова сода|сода харчова", {
    ml: 0.93,
    ...spice
  }),
  usda("gelatin", 169599, "gelatin|gelatine", "желатин"),
  usda("vanilla-extract", 173471, "vanilla extract|vanilla", "ванільний екстракт|екстракт ванілі", {
    ml: 0.88,
    ...spice
  }),
  typical("vanilla-sugar", [398, 0, 0, 99.5], "vanilla sugar", "ванільний цукор|цукор ванільний", spice),
  typical("citric-acid", [0, 0, 0, 0], "citric acid", "лимонна кислота", spice),
  usda("salt", 173468, "salt|sea salt|table salt|kosher salt", "сіль|морська сіль|кухонна сіль", {
    ml: 1.22,
    ...spice
  }),
  usda(
    "water",
    173647,
    "water|boiling water|warm water|cold water|hot water|ice water",
    "вода|окріп|кип'яток|тепла вода|холодна вода|гаряча вода",
    {
      ml: 1,
      ...spice
    }
  ),
  typical("ice", [0, 0, 0, 0], "ice|ice cubes", "лід|кубики льоду", spice),
  usda(
    "black-pepper",
    170931,
    "black pepper|ground black pepper|ground pepper|peppercorns|black peppercorns",
    "чорний перець|перець чорний|мелений чорний перець|чорний мелений перець|перець чорний мелений|перець горошком|чорний перець горошком",
    spice
  ),
  // "Перець" alone is the spice in a pinch and a vegetable by the piece or the hundred grams.
  usda("pepper", 170931, "pepper", "перець", { atMost: 10, ...spice }),
  typical(
    "salt-and-pepper",
    [0, 0, 0, 0],
    "salt and pepper|salt pepper",
    "сіль і перець|сіль та перець|сіль перець|перець і сіль",
    {
      atMost: 15,
      ...spice
    }
  ),
  usda(
    "allspice",
    171315,
    "allspice",
    "запашний перець|перець запашний|духмяний перець|перець духмяний горошком",
    spice
  ),
  usda(
    "paprika",
    171329,
    "paprika|sweet paprika|smoked paprika",
    "паприка|солодка паприка|копчена паприка|мелена паприка",
    spice
  ),
  usda(
    "cayenne",
    170932,
    "cayenne|cayenne pepper|chili flakes|chili powder",
    "каєнський перець|перець каєнський|пластівці чилі|мелений чилі|червоний гострий перець",
    spice
  ),
  usda("cinnamon", 171320, "cinnamon|ground cinnamon|cinnamon stick", "кориця|мелена кориця|паличка кориці", spice),
  usda("nutmeg", 171326, "nutmeg|ground nutmeg", "мускатний горіх|горіх мускатний", spice),
  usda("cloves", 171321, "cloves|ground cloves", "гвоздика", spice),
  usda("cardamom", 170919, "cardamom", "кардамон", spice),
  usda("cumin", 170923, "cumin|cumin seeds|ground cumin", "кумін|зіра", spice),
  usda(
    "coriander-seed",
    170922,
    "coriander|ground coriander|coriander seeds",
    "коріандр|мелений коріандр|насіння коріандру",
    spice
  ),
  usda("turmeric", 172231, "turmeric|ground turmeric", "куркума", spice),
  usda("curry", 170924, "curry powder|curry", "каррі|карі|приправа каррі", spice),
  usda("oregano", 171328, "oregano|dried oregano", "орегано|материнка", spice),
  usda("dried-basil", 171317, "dried basil", "сушений базилік|базилік сушений", spice),
  usda("thyme", 170938, "thyme|dried thyme", "чебрець|тим'ян", spice),
  usda("rosemary", 171333, "rosemary|dried rosemary", "розмарин", spice),
  usda("bay-leaf", 170917, "bay leaf|bay leaves|laurel leaf", "лавровий лист|лавровий листок|лаврове листя", {
    piece: 0.2,
    ...spice
  }),
  usda("dried-dill", 171322, "dried dill", "сушений кріп|кріп сушений", spice),
  usda("dried-parsley", 170930, "dried parsley", "сушена петрушка|петрушка сушена", spice),
  usda("ground-ginger", 170926, "ground ginger|dried ginger", "мелений імбир|імбир мелений|сушений імбир", spice),
  usda(
    "garlic-powder",
    171325,
    "garlic powder|granulated garlic",
    "часниковий порошок|сушений часник|гранульований часник",
    spice
  ),
  usda("onion-powder", 171327, "onion powder", "цибулевий порошок|сушена цибуля", spice),
  typical(
    "italian-herbs",
    [260, 10, 6, 45],
    "italian herbs|italian seasoning|provencal herbs",
    "італійські трави|прованські трави",
    spice
  ),
  typical("khmeli-suneli", [300, 12, 8, 50], "khmeli suneli", "хмелі-сунелі|хмелі сунелі", spice),
  usda("mustard", 172234, "mustard|yellow mustard|dijon mustard", "гірчиця|діжонська гірчиця|гірчиця діжонська", {
    ml: "cup"
  }),
  usda("horseradish", 173472, "horseradish|prepared horseradish", "хрін|тертий хрін", { ml: 1.01, ...spice }),
  usda("vinegar", 172237, "vinegar|white vinegar|distilled vinegar", "оцет|столовий оцет|оцет 9%", {
    ml: "cup",
    ...spice
  }),
  usda("cider-vinegar", 173469, "apple cider vinegar|cider vinegar", "яблучний оцет|оцет яблучний", {
    ml: 1.01,
    ...spice
  }),
  usda("balsamic", 172241, "balsamic vinegar|balsamic", "бальзамічний оцет|оцет бальзамічний|бальзамік", { ml: 1.08 }),
  usda("soy-sauce", 174277, "soy sauce", "соєвий соус|соус соєвий", { ml: "cup" }),
  usda("fish-sauce", 174531, "fish sauce", "рибний соус|соус рибний", { ml: 1.2 }),
  usda("oyster-sauce", 174529, "oyster sauce", "устричний соус|соус устричний", { ml: 1.18 }),
  usda("teriyaki", 171167, "teriyaki sauce|teriyaki", "соус теріякі|теріякі", { ml: 1.15 }),
  usda("ketchup", 168556, "ketchup|catsup", "кетчуп", { ml: 1.14 }),
  usda("pesto", 171579, "pesto", "песто|соус песто", { ml: 1.05 }),
  usda("hummus", 174289, "hummus", "хумус"),
  usda("chicken-broth", 172884, "homemade chicken stock", "домашній курячий бульйон", {
    ml: 1,
    assumed: "chicken broth|chicken stock|курячий бульйон|бульйон курячий"
  }),
  usda("beef-broth", 171538, "canned beef broth", "яловичий бульйон із банки", {
    ml: 1,
    assumed: "beef broth|beef stock|яловичий бульйон|бульйон яловичий|м'ясний бульйон"
  }),
  usda("vegetable-broth", 171583, "canned vegetable broth", "овочевий бульйон із банки", {
    ml: 1,
    assumed: "vegetable broth|vegetable stock|овочевий бульйон|бульйон овочевий"
  }),
  usda("white-wine", 174837, "white wine|dry white wine", "біле вино|біле сухе вино|вино біле сухе", { ml: 0.99 }),
  usda("red-wine", 173190, "red wine|dry red wine", "червоне вино|червоне сухе вино|вино червоне сухе", { ml: 0.99 }),
  usda("beer", 168746, "beer", "пиво", { ml: 1.01 }),
  usda("coffee", 171890, "coffee|brewed coffee|espresso", "кава|заварена кава|еспресо", { ml: 1 })
]

export const foods: readonly Listed[] = [
  ...eggsAndDairy,
  ...fats,
  ...meat,
  ...fish,
  ...vegetables,
  ...fruitAndNuts,
  ...grainsAndBread,
  ...pantry
]
