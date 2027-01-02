/**
 * One thing the chef knows about cooking a food well or safely. `id` is the rule's number in the
 * household's list: it stays with its rule, and a removed number is not used again. The words are
 * what the chef reads, so they are in the chef's instruction language.
 */
export interface TechniqueRule {
  readonly id: number
  readonly foods: readonly string[]
  readonly methods: readonly string[]
  /** What to do. */
  readonly practice: string
  readonly why: string
  /** When it does not apply. */
  readonly except?: string
  /** `safety` holds whatever anyone asks. `disputed` is never stated as certain. */
  readonly standing?: "safety" | "disputed"
}

export const techniqueRules: readonly TechniqueRule[] = [
  // Onion, garlic, spices
  {
    id: 1,
    foods: ["onion"],
    methods: ["fry"],
    practice: "Fry onion first, apart from juicy vegetables.",
    why: "With them it stews in their juice and never turns golden."
  },
  {
    id: 2,
    foods: ["garlic"],
    methods: ["fry"],
    practice: "Add garlic 30–60 seconds before the liquid or the next food goes in.",
    why: "It burns much faster than onion and turns bitter."
  },
  {
    id: 3,
    foods: ["ground spices"],
    methods: ["fry"],
    practice: "Warm ground spices in fat for 30–60 seconds.",
    why: "Many aromas dissolve in fat, not water.",
    except: "a dry pan, where they burn"
  },
  {
    id: 4,
    foods: ["tomato paste"],
    methods: ["fry"],
    practice: "Fry tomato paste for 2–3 minutes until it darkens.",
    why: "The raw taste goes and the flavour deepens."
  },
  {
    id: 5,
    foods: ["herbs"],
    methods: ["season"],
    practice: "Add dried herbs early, and soft fresh ones such as parsley, dill and basil at the end.",
    why: "Dried need time; fresh lose their aroma with long heat."
  },
  {
    id: 6,
    foods: ["onion"],
    methods: ["salad"],
    practice: "Soak raw onion for a salad 10 minutes in cold water.",
    why: "It turns milder."
  },
  // Mushrooms and vegetables
  {
    id: 7,
    foods: ["mushrooms"],
    methods: ["fry"],
    practice: "Start mushrooms with a splash of water, let it boil off, and only then add oil.",
    why: "They collapse first, so they soak up less oil and brown better."
  },
  {
    id: 8,
    foods: ["vegetables"],
    methods: ["roast"],
    practice: "Roast vegetables at 220 °C in one layer with gaps.",
    why: "Crowded, they steam instead of browning."
  },
  {
    id: 9,
    foods: ["green vegetables"],
    methods: ["boil"],
    practice: "Boil green vegetables briefly in plenty of boiling salted water; for a salad, chill them in iced water.",
    why: "They stay bright."
  },
  {
    id: 10,
    foods: ["green vegetables"],
    methods: ["season"],
    practice: "Add lemon or vinegar to green vegetables just before serving.",
    why: "Acid soon turns them olive grey."
  },
  {
    id: 11,
    foods: ["courgette", "potato"],
    methods: ["fritters"],
    practice: "Salt grated courgette or potato for fritters and squeeze it dry.",
    why: "Wet, they go soggy and brown badly."
  },
  {
    id: 12,
    foods: ["aubergine"],
    methods: ["fry"],
    practice: "Salt aubergine for 30 minutes and pat it dry before frying.",
    why: "It soaks up less oil."
  },
  {
    id: 13,
    foods: ["potato", "beans", "onion"],
    methods: ["stew", "boil"],
    practice: "Add tomatoes, vinegar or wine once potatoes, beans or onion are already soft.",
    why: "In acid they soften very slowly."
  },
  // Potatoes, grains, pulses
  {
    id: 14,
    foods: ["potato"],
    methods: ["boil"],
    practice: "Start whole or large pieces of potato in cold water.",
    why: "In boiling water the outside falls apart before the middle is done."
  },
  {
    id: 15,
    foods: ["potato"],
    methods: ["roast"],
    practice:
      "For crisp roast potatoes, first boil the pieces with baking soda (1–1.5 g per litre), shake them in the pot and roast at 230 °C.",
    why: "Alkaline water softens the surface, and the rough starchy layer makes a thick crust."
  },
  {
    id: 16,
    foods: ["potato"],
    methods: ["mash"],
    practice: "Mash with hot milk and never in a blender.",
    why: "A blender makes the starch gluey."
  },
  {
    id: 17,
    foods: ["rice"],
    methods: ["boil"],
    practice: "For fluffy rice, rinse it, and leave it covered 10 minutes after cooking.",
    why: "Less surface starch and even steam keep the grains apart.",
    except: "risotto, which needs the starch: don't rinse"
  },
  {
    id: 18,
    foods: ["dried beans"],
    methods: ["soak"],
    practice: "Soak beans in salted water, 15 g salt per litre.",
    why: "The skins turn softer and split less."
  },
  {
    id: 19,
    foods: ["red kidney beans"],
    methods: ["boil"],
    practice: "Boil soaked red kidney beans hard for at least 10 minutes.",
    why: "Raw or only warmed, they are poisonous.",
    standing: "safety"
  },
  // Pasta and sauces
  {
    id: 20,
    foods: ["pasta"],
    methods: ["sauce"],
    practice: "Finish pasta for its last 1–2 minutes in the sauce with a few spoons of its cooking water.",
    why: "The starch binds sauce and pasta."
  },
  {
    id: 21,
    foods: ["pasta"],
    methods: ["boil"],
    practice: "Don't rinse pasta.",
    why: "The starch washes off and the sauce clings less.",
    except: "a cold salad"
  },
  {
    id: 22,
    foods: ["cornstarch"],
    methods: ["sauce"],
    practice: "Stir cornstarch into cold water, add it near the end and bring to the boil.",
    why: "Dry it clumps, unboiled it won't thicken, and long boiling thins the sauce again."
  },
  {
    id: 23,
    foods: ["hard cheese"],
    methods: ["sauce"],
    practice: "Stir hard cheese in off the heat.",
    why: "High heat makes it clump and let go of its fat."
  },
  {
    id: 24,
    foods: ["sour cream", "yoghurt"],
    methods: ["sauce", "stew"],
    practice: "Add sour cream or yoghurt at the end and don't let it boil; a fattier one or a spoon of flour helps.",
    why: "They curdle."
  },
  {
    id: 25,
    foods: ["meat", "vegetables"],
    methods: ["fry", "sauce"],
    practice: "After frying, pour liquid into the pan and scrape up the browned bits.",
    why: "They are the best base for a sauce.",
    except: "a black, burnt bottom"
  },
  {
    id: 26,
    foods: ["butter"],
    methods: ["sauce"],
    practice: "Whisk cold butter into a sauce at the end, off the heat.",
    why: "The sauce turns glossy and thicker; boiled, the butter separates."
  },
  // Meat
  {
    id: 27,
    foods: ["mince"],
    methods: ["fry", "sauce"],
    practice:
      "For a quick sauce, fry the mince first, in one layer, unstirred until browned; take it out and cook the vegetables in its fat.",
    why: "With the vegetables it stews instead of browning.",
    except: "a bolognese simmered 3–4 hours, where mince is only cooked until it changes colour"
  },
  {
    id: 28,
    foods: ["meat"],
    methods: ["fry"],
    practice: "Pat meat dry with paper before frying.",
    why: "No crust forms while the surface is wet."
  },
  {
    id: 29,
    foods: ["meat"],
    methods: ["fry"],
    practice: "Fry in batches without crowding the pan.",
    why: "A crowded pan cools and the meat boils in its juice."
  },
  {
    id: 30,
    foods: ["steak"],
    methods: ["season"],
    practice: "Salt a steak at least 40 minutes ahead, or just before frying.",
    why: "After 10–20 minutes salt has drawn juice to the surface."
  },
  {
    id: 31,
    foods: ["poultry", "large cuts"],
    methods: ["roast", "fry"],
    practice:
      "Poultry reaches 74 °C in its thickest part. A large cut of other meat comes off a little before its target.",
    why: "Heat climbs another 3–8 °C off the stove; resting adds no juiciness, it only helps hit the doneness.",
    standing: "safety"
  },
  {
    id: 32,
    foods: ["chicken breast"],
    methods: ["fry", "roast"],
    practice: "Pound chicken breast to an even thickness.",
    why: "Otherwise the thin end dries while the thick one cooks."
  },
  {
    id: 33,
    foods: ["chicken breast"],
    methods: ["brine"],
    practice: "Brine chicken breast 30–60 minutes (50 g salt per litre), pat it dry and salt the dish less.",
    why: "It stays juicier."
  },
  {
    id: 34,
    foods: ["meat"],
    methods: ["stew"],
    practice: "Stew neck, shoulder or shin, not lean meat.",
    why: "Connective tissue turns tender, while lean meat dries out."
  },
  {
    id: 35,
    foods: ["meat"],
    methods: ["stew"],
    practice: "Stew at a bare simmer.",
    why: "A hard boil makes meat dry and stringy."
  },
  {
    id: 36,
    foods: ["sliced meat"],
    methods: ["stir-fry"],
    practice: "Toss thinly sliced meat with cornstarch and soy sauce for 15 minutes before stir-frying.",
    why: "It stays tender and the sauce clings."
  },
  {
    id: 37,
    foods: ["meat"],
    methods: ["cut"],
    practice: "Slice meat across the grain.",
    why: "Short fibres are easier to chew."
  },
  {
    id: 38,
    foods: ["meat"],
    methods: ["sous vide"],
    practice: "After sous vide, pat meat dry and sear it very briefly on high heat.",
    why: "It is already done, and long frying dries it."
  },
  // Cutlets and breading
  {
    id: 39,
    foods: ["mince"],
    methods: ["cutlets"],
    practice: "Put bread soaked in milk into cutlets.",
    why: "It holds the juice."
  },
  {
    id: 40,
    foods: ["mince"],
    methods: ["cutlets", "burgers"],
    practice: "Knead cutlet mince with salt until sticky; salt burgers only on the outside, just before frying.",
    why: "Salt binds meat, which a cutlet needs and which makes a burger tough."
  },
  {
    id: 41,
    foods: ["breading"],
    methods: ["fry"],
    practice: "Bread a dry surface in flour, then egg, then crumbs.",
    why: "The coating stays on."
  },
  {
    id: 42,
    foods: ["breading"],
    methods: ["fry"],
    practice: "Let breaded food rest 10 minutes, then fry it at 170–175 °C.",
    why: "In cooler oil the coating turns greasy."
  },
  {
    id: 43,
    foods: ["fried food"],
    methods: ["fry"],
    practice: "Set fried food on a rack, not stacked on a plate.",
    why: "Steam collects underneath and softens the crust."
  },
  // Fish and eggs
  {
    id: 44,
    foods: ["fish"],
    methods: ["fry"],
    practice: "Pat fish dry, lay it skin down and press it for the first seconds.",
    why: "The skin stays flat and turns crisp."
  },
  {
    id: 45,
    foods: ["fish"],
    methods: ["fry"],
    practice: "Leave fish alone until it comes off the pan by itself.",
    why: "Pulled early, it tears."
  },
  {
    id: 46,
    foods: ["eggs"],
    methods: ["boil"],
    practice:
      "Lower eggs into water already boiling, or steam them. Whether an ice bath afterwards eases peeling is not settled.",
    why: "Started hot, they peel far more easily.",
    standing: "disputed"
  },
  {
    id: 47,
    foods: ["eggs"],
    methods: ["fry"],
    practice: "Take an omelette or scramble off the heat slightly underdone.",
    why: "It finishes in its own heat."
  },
  // Soups and borshch
  {
    id: 48,
    foods: ["beetroot"],
    methods: ["soup"],
    practice: "Stew beetroot apart with something sour and add it to borshch at the end.",
    why: "Acid keeps the colour."
  },
  {
    id: 49,
    foods: ["potato"],
    methods: ["soup"],
    practice: "Put potato into borshch before the tomatoes and the soured beetroot.",
    why: "Otherwise it stays hard for a long time."
  },
  {
    id: 50,
    foods: ["grains", "pasta"],
    methods: ["soup"],
    practice: "Cook grain or pasta apart for a soup that keeps several days.",
    why: "In the soup they drink the broth and go mushy."
  },
  // Salads, baking, finishing
  {
    id: 51,
    foods: ["salad leaves"],
    methods: ["salad"],
    practice: "Dry the leaves well, and salt and dress a salad just before serving.",
    why: "Salt draws out juice, and dressing slides off wet leaves."
  },
  {
    id: 52,
    foods: ["pancakes", "muffins"],
    methods: ["bake"],
    practice: "Mix pancake or muffin batter only until no dry flour shows.",
    why: "Overmixed, it turns rubbery."
  },
  {
    id: 53,
    foods: ["crêpes"],
    methods: ["batter"],
    practice: "Rest crêpe batter 30 minutes.",
    why: "The flour swells and the crêpes tear less."
  },
  {
    id: 54,
    foods: ["yeast"],
    methods: ["bake"],
    practice: "Keep the liquid for yeast at 40 °C or below.",
    why: "Hot liquid kills it."
  },
  {
    id: 55,
    foods: ["nuts", "seeds"],
    methods: ["toast"],
    practice: "Toast nuts and seeds in a dry pan.",
    why: "Their aroma grows much stronger."
  },
  {
    id: 56,
    foods: ["any dish"],
    methods: ["season"],
    practice: "When a dish tastes flat, try a little acid before more salt.",
    why: "What is missing is often lemon or vinegar."
  },
  // Cooking ahead
  {
    id: 57,
    foods: ["pasta", "vegetables"],
    methods: ["cook ahead"],
    practice: "Slightly undercook pasta and vegetables that will be reheated.",
    why: "They finish while reheating."
  },
  {
    id: 58,
    foods: ["any dish"],
    methods: ["cook ahead"],
    practice: "Store crunchy parts, sauce and fresh greens apart.",
    why: "Together everything goes soggy."
  },
  {
    id: 59,
    foods: ["rice"],
    methods: ["cook ahead"],
    practice: "Cool cooked rice fast in a thin layer and get it into the fridge within an hour.",
    why: "Bacteria multiply quickly in warm rice.",
    standing: "safety"
  },
  {
    id: 60,
    foods: ["soups", "sauces"],
    methods: ["cook ahead"],
    practice: "Cool soups and sauces in shallow containers.",
    why: "A big pot stays warm for hours."
  },
  // Stews and rich sauces
  {
    id: 61,
    foods: ["meat"],
    methods: ["stew"],
    practice: "Brown stew meat in large pieces like steaks, and cut it up afterwards.",
    why: "It browns well without drying as small cubes do."
  },
  {
    id: 62,
    foods: ["stock"],
    methods: ["sauce", "stew"],
    practice: "Add gelatine to shop stock for a sauce or stew, about 28 g per litre in a bolognese.",
    why: "It lacks the gelatine bones give; the sauce turns silky and the fat stays in.",
    except: "vegetarians and others who don't eat gelatine"
  },
  {
    id: 63,
    foods: ["meat"],
    methods: ["sauce", "stew"],
    practice: "Add a little fish sauce, anchovy or soy sauce to meat sauces and stews.",
    why: "No fishy taste, and the meat flavour deepens, all the more beside tomato.",
    except: "anyone who doesn't eat fish or soy takes another of these, or none"
  },
  {
    id: 64,
    foods: ["bolognese"],
    methods: ["braise"],
    practice: "Simmer bolognese uncovered in a 150 °C oven for 3–4 hours.",
    why: "The browned top deepens the flavour and the meat turns tender."
  },
  // Steak, wings, burgers, wok
  {
    id: 65,
    foods: ["steak"],
    methods: ["fry"],
    practice: "Turn a steak often, even every 30 seconds.",
    why: "It cooks faster and more evenly and still crusts."
  },
  {
    id: 66,
    foods: ["steak"],
    methods: ["dry"],
    practice: "Dry a steak uncovered on a rack in the fridge, from overnight to two days.",
    why: "A wet surface can't pass 100 °C, so it won't brown."
  },
  {
    id: 67,
    foods: ["thick steak"],
    methods: ["roast", "fry"],
    practice: "Warm a thick steak slowly in the oven first and sear it at the end.",
    why: "It is even right through, and its dry surface browns fast."
  },
  {
    id: 68,
    foods: ["chicken wings"],
    methods: ["roast"],
    practice:
      "Toss wings with baking powder, salt and cornstarch (10 g of each per 900 g), leave them uncovered in the fridge 8–24 hours and roast at 230 °C.",
    why: "The skin browns and crackles without deep-frying.",
    except: "baking soda is no substitute for the baking powder"
  },
  {
    id: 69,
    foods: ["mince"],
    methods: ["burgers"],
    practice: "Shape a burger a little wider than the bun, and dent the middle of a thick one.",
    why: "It shrinks and domes as it fries."
  },
  {
    id: 70,
    foods: ["sliced red meat"],
    methods: ["stir-fry"],
    practice:
      "Work thinly sliced meat through cold water, squeeze it well and marinate with a pinch of baking soda (about 2 g per 450 g).",
    why: "It turns more tender.",
    except: "never wash poultry, which spreads bacteria around the kitchen"
  },
  {
    id: 71,
    foods: ["rice"],
    methods: ["stir-fry"],
    practice:
      "For fried rice, dry the cooked rice: 15 minutes spread thin, or cooled fast and left overnight in the fridge.",
    why: "Wet rice steams and clumps."
  },
  {
    id: 72,
    foods: ["sauce"],
    methods: ["wok"],
    practice: "Pour a little sauce down the hot side of the wok, not onto the food.",
    why: "It sears at once and the dish stays dry."
  },
  {
    id: 73,
    foods: ["any stir-fry"],
    methods: ["wok"],
    practice: "On a home hob, stir-fry in very small batches and let the wok reheat between them.",
    why: "The hob is weak, and a full wok starts to stew."
  },
  {
    id: 74,
    foods: ["pasta"],
    methods: ["boil"],
    practice: "Boil pasta in less water, about a litre per 225 g, and stir at the start.",
    why: "It boils sooner and the starchier water binds the sauce better."
  },
  {
    id: 75,
    foods: ["cheese"],
    methods: ["sauce"],
    practice: "Make a cheese sauce with unsweetened evaporated milk and a little cornstarch.",
    why: "Milk protein and starch stop the cheese splitting."
  },
  {
    id: 76,
    foods: ["eggs"],
    methods: ["scramble"],
    practice: "Salt and beat eggs for a scramble 15 minutes ahead.",
    why: "They come out a little more tender, though the difference is small."
  },
  {
    id: 77,
    foods: ["eggs"],
    methods: ["poach"],
    practice: "Drain an egg for poaching through a fine sieve, and put no vinegar in the water.",
    why: "The sieve takes away the thin white that frays, and vinegar toughens the surface."
  },
  {
    id: 78,
    foods: ["mushrooms"],
    methods: ["wash"],
    practice: "Mushrooms may be washed.",
    why: "They take up only about 2% of their weight, which boils off in the pan."
  },
  {
    id: 79,
    foods: ["onion"],
    methods: ["caramelize"],
    practice:
      "To caramelize onion faster, one may add a pinch of baking soda (at most 1 g per 450 g) and splashes of water.",
    why: "It darkens sooner but turns softer, and slow onion may well taste sweeter.",
    standing: "disputed"
  }
]
