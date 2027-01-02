import {
  type AgentFailure,
  type Heat,
  type ImportFailure,
  importOutageTexts,
  type ImportStage,
  type Locale,
  type Meal,
  type PantryChangeKind,
  type PantryPlace,
  type StapleLevel,
  type Unit,
  aiLimitText,
  turnRefusalTexts,
  modelFailureTexts,
  outageText,
  type ServiceCause
} from "@refood/domain"
import type { UndoOutcome } from "./Ports.ts"

type HobLevel = Extract<Heat, { readonly _tag: "Hob" }>["level"]
type StageName = Exclude<ImportStage["_tag"], "Completed" | "NeedsInput" | "Failed">

/** Every sentence the bot says, in both languages. Texts are plain: the sender escapes them. */
export interface Messages {
  readonly help: string
  /** How to link, above a button that links and one that opens Connections in the app. */
  readonly linkPrompt: string
  readonly linkButton: string
  readonly connectionsButton: string
  /** When something of refood's own failed, to someone who may not be linked. */
  readonly somethingWrong: string
  readonly unsupported: string
  readonly linkSentPrivately: string
  readonly linkOpenPrivately: (deepLink: string) => string
  readonly linked: string
  readonly alreadyLinked: string
  readonly unlinked: string
  readonly needHousehold: string
  readonly reset: string
  readonly busy: string
  readonly cancelled: string
  readonly missingLink: string
  readonly missingQuestion: string
  readonly thinking: string
  /** How far a cart is filled, shown until the answer starts. */
  readonly progress: (done: number, total: number) => string
  readonly assistantUnavailable: string
  readonly agentFailed: Readonly<Record<AgentFailure, string>>
  readonly stage: Readonly<Record<StageName, string>>
  readonly step: (number: number, total: number, label: string) => string
  readonly importFailed: Readonly<Record<ImportFailure, string>>
  /** Follows `importFailed.tooLong`: how long a video may be. */
  readonly videoLimit: (minutes: number, seconds: number) => string
  readonly deliveryFailed: string
  readonly saved: string
  readonly notSavedServings: string
  readonly servings: (count: number) => string
  /** A Recipe's calories, `figure` with its marks: of one serving, or of the whole dish. */
  readonly energy: (figure: string) => string
  readonly notCounted: (count: number) => string
  readonly ingredients: string
  readonly method: string
  readonly estimate: string
  readonly fromFrame: string
  readonly fromPhoto: string
  readonly grounded: (title: string) => string
  readonly source: string
  readonly shortened: string
  readonly undo: string
  /** A button that applies a change the agent proposed, by the tool that would make it. */
  readonly apply: (tool: string) => string
  readonly cartProposed: string
  readonly cartRemove: (product: string) => string
  readonly cartAdd: (product: string) => string
  readonly cartPieces: (amount: string) => string
  readonly cartKilos: (amount: string) => string
  readonly cartPerKg: (price: string) => string
  readonly cartWas: (amount: string) => string
  readonly cartAtLeast: (amount: string) => string
  readonly cartUnchanged: (amount: string) => string
  readonly cartTotal: (sum: string) => string
  readonly cartUnpriced: (count: number) => string
  readonly cartUnnamed: string
  readonly expiredAction: string
  readonly undone: Readonly<Record<UndoOutcome, string>>
  readonly units: Readonly<Record<Unit, string>>
  readonly minutes: (count: number) => string
  readonly prepTime: (time: string) => string
  readonly cookTime: (time: string) => string
  readonly totalTime: (time: string) => string
  readonly equipment: (list: string) => string
  readonly tips: string
  readonly storage: string
  readonly optional: string
  readonly substitutes: (list: string) => string
  readonly asWritten: (words: string) => string
  readonly inStep: (list: string) => string
  readonly doneWhen: (sign: string) => string
  readonly hob: Readonly<Record<HobLevel, string>>
  readonly oven: (celsius: number) => string
  readonly airFryer: (celsius: number) => string
  readonly photoCredit: (credit: string) => string
  readonly save: string
  readonly recipeList: string
  readonly weekPlan: (date: string) => string
  readonly mealPrep: (title: string, day: string, time: string) => string
  readonly meals: Readonly<Record<Meal, string>>
  readonly emptyPlan: string
  readonly weekDraft: (date: string) => string
  readonly weekDraftHint: string
  readonly shoppingList: string
  readonly emptyShoppingList: string
  readonly products: string
  readonly outOfStock: string
  /** What a Silpo cart quantity counts. */
  readonly cartUnits: Readonly<Record<"kg" | "pcs", string>>
  readonly cartCard: (added: number, removed: number, changed: number) => string
  readonly noteCard: (text: string) => string
  readonly pantryChanged: string
  readonly pantryContents: string
  readonly pantryEmpty: string
  readonly pantryKinds: Readonly<Record<PantryChangeKind, string>>
  readonly pantryPlaces: Readonly<Record<PantryPlace, string>>
  readonly stapleLevels: Readonly<Record<StapleLevel, string>>
  /** How much more was used than there was. */
  readonly pantryShort: (amount: string) => string
  readonly importCard: string
  readonly emptyAnswer: string
}

/** What each tool the agent may propose does, by tool name. */
const actionsEn = new Map([
  ["save_suggestion", "save the recipe"],
  ["delete_recipe", "delete the recipe"],
  ["update_kitchen_notes", "change Kitchen notes"],
  ["update_pantry", "change the Pantry"],
  ["set_meal_slot", "change the plan"],
  ["mark_meal_slot", "change the plan"],
  ["remove_meal_slot", "remove the meal from the plan"],
  ["generate_shopping_list", "make a shopping list"],
  ["update_shopping_list_items", "change the shopping list"],
  ["silpo_sync_cart", "change the Silpo cart"],
  ["revert_checkpoint", "undo an earlier change"]
])

const actionsUk = new Map([
  ["save_suggestion", "зберегти рецепт"],
  ["delete_recipe", "видалити рецепт"],
  ["update_kitchen_notes", "змінити кухонні нотатки"],
  ["update_pantry", "змінити комору"],
  ["set_meal_slot", "змінити план"],
  ["mark_meal_slot", "змінити план"],
  ["remove_meal_slot", "прибрати страву з плану"],
  ["generate_shopping_list", "скласти список покупок"],
  ["update_shopping_list_items", "змінити список покупок"],
  ["silpo_sync_cart", "змінити кошик Сільпо"],
  ["revert_checkpoint", "скасувати попередню зміну"]
])

const en: Messages = {
  help: "Send a YouTube or Instagram Reel link, or a photo of a recipe, and I will import it. In a private chat you can also just talk to me.\n\nIn groups use /recipe <link>, /ask <question>, mention me or reply to me.\n\n/reset — start the conversation over\n/unlink — disconnect this Telegram account from refood",
  linkPrompt:
    "Your Telegram is not linked to refood yet. To link it, press “Link Telegram”, sign in and confirm. The button works once, for 10 minutes, and only for this Telegram account, so do not forward this message.\n\n“Connections” shows your linked accounts in the app.",
  linkButton: "Link Telegram",
  connectionsButton: "Connections",
  somethingWrong:
    "Something went wrong on my side. Please try again in a minute. Linked accounts are under “Connections” in the app.",
  unsupported: "I can read text, links and photos of recipes. Send me one of those.",
  linkSentPrivately: "You need to link your refood account first. I sent you the link in a private chat.",
  linkOpenPrivately: (deepLink) =>
    `You need to link your refood account first. Open a private chat with me and press Start: ${deepLink}`,
  linked: "Your refood account is linked. Send me a recipe link or a question.",
  alreadyLinked: "This Telegram account is already linked. Send /unlink to disconnect it.",
  unlinked: "Disconnected. I can no longer act for you.",
  needHousehold: "Create or join a household in the refood web app first.",
  reset: "The conversation starts over.",
  busy: "I am still working on your earlier messages. Please try again in a moment.",
  cancelled: "Cancelled.",
  missingLink: "Send one YouTube, Instagram or recipe page link after /recipe.",
  missingQuestion: "Write your question after /ask.",
  thinking: "Thinking…",
  progress: (done, total) => `Products in the cart: ${String(done)} of ${String(total)}`,
  assistantUnavailable: "The assistant is unavailable right now. Please try again later.",
  agentFailed: {
    threadNotFound: "This conversation is gone. Send /reset to start over.",
    ...modelFailureTexts("en"),
    quotaExhausted: aiLimitText("en"),
    ...turnRefusalTexts("en"),
    replyIncomplete: "My answer was cut off. Please ask again.",
    storageUnavailable: "I could not reach your refood data. Please try again.",
    timedOut: "That took too long. Please try again.",
    actionFailed: "That change did not work.",
    photoGone: "A photo did not arrive. Please send it again.",
    threadBusy: "I am still answering your last message. Send this again once I am done.",
    messageRepeated: "I have answered this message already."
  },
  stage: {
    Validating: "Checking the link",
    ReadingSource: "Reading the source",
    Downloading: "Downloading the video",
    SamplingFrames: "Sampling frames",
    Extracting: "Writing down the recipe",
    Grounding: "Filling the gaps"
  },
  step: (number, total, label) => `Step ${number.toString()}/${total.toString()} — ${label}…`,
  importFailed: {
    ...importOutageTexts("en"),
    unsupportedSource: "I cannot import from that source.",
    sourceUnavailable: "There is nothing I can read at that link. It may be private or removed. Check the link.",
    tooLarge: "It is too large to import.",
    tooLong: "The video is too long to import.",
    noRecipeFound: "I found no recipe there.",
    modelUnavailable: "I could not read this recipe. Paste its text, or send a photo of it.",
    timedOut: "The import took too long. Please try again.",
    cancelled: "Cancelled."
  },
  videoLimit: (minutes, seconds) =>
    `It can be up to ${[minutes > 0 ? `${minutes.toString()} min` : "", seconds > 0 ? `${seconds.toString()} s` : ""].filter(Boolean).join(" ")}.`,
  deliveryFailed: "The recipe was read, but I could not send it here.",
  saved: "Saved to your recipes.",
  notSavedServings: "Not saved: the number of servings is unknown.",
  servings: (count) => `Servings: ${count.toString()}`,
  energy: (figure) => `${figure} kcal per person`,
  notCounted: (count) => `ingredients not counted: ${count.toString()}`,
  ingredients: "Ingredients",
  method: "Method",
  estimate: "estimate",
  fromFrame: "read from the video",
  fromPhoto: "read from the photo",
  grounded: (title) => `Gaps filled from a similar catalogue recipe: ${title}`,
  source: "Source",
  shortened: "Shortened to fit Telegram.",
  undo: "Undo",
  apply: (tool) => `Apply: ${actionsEn.get(tool) ?? "the proposed change"}`,
  cartProposed: "Proposed for the Silpo cart, not changed yet:",
  cartRemove: (product) => `remove “${product}”`,
  cartAdd: (product) => `add “${product}”`,
  cartPieces: (amount) => `${amount} pcs`,
  cartKilos: (amount) => `${amount} kg`,
  cartPerKg: (price) => `${price} per kg`,
  cartWas: (amount) => `was ${amount}`,
  cartAtLeast: (amount) => `at least ${amount}`,
  cartUnchanged: (amount) => `${amount}, no change`,
  cartTotal: (sum) => `Estimated total for these products: ≈ ${sum}, at the prices when this was proposed.`,
  cartUnpriced: (count) => `Not counted, no price: ${String(count)}.`,
  cartUnnamed:
    "The proposed Silpo cart change has a product without a name, so it cannot be applied. Ask me to find the products again.",
  expiredAction: "This button is no longer active.",
  undone: {
    undone: "Undone.",
    alreadyUndone: "Already undone.",
    changedSince: "Not undone: something changed since.",
    windowPassed: "Not undone: the undo window has passed.",
    notFound: "There is nothing to undo.",
    cartNotRestored: "Undone in refood. The Silpo cart could not be restored: check it in Silpo."
  },
  units: {
    g: "g",
    kg: "kg",
    ml: "ml",
    l: "l",
    tsp: "tsp",
    tbsp: "tbsp",
    cup: "cup",
    glass: "glass",
    piece: "pcs"
  },
  minutes: (count) => `${count.toString()} min`,
  prepTime: (time) => `Prep ${time}`,
  cookTime: (time) => `Cook ${time}`,
  totalTime: (time) => `Total ${time}`,
  equipment: (list) => `Equipment: ${list}`,
  tips: "Tips",
  storage: "Storage and reheating",
  optional: "optional",
  substitutes: (list) => `or: ${list}`,
  asWritten: (words) => `as written: ${words}`,
  inStep: (list) => `In this step: ${list}`,
  doneWhen: (sign) => `Done when: ${sign}`,
  hob: {
    low: "low heat",
    mediumLow: "medium-low heat",
    medium: "medium heat",
    mediumHigh: "medium-high heat",
    high: "high heat"
  },
  oven: (celsius) => `oven ${celsius.toString()} °C`,
  airFryer: (celsius) => `air fryer ${celsius.toString()} °C`,
  photoCredit: (credit) => `Photo: ${credit}`,
  save: "Save recipe",
  recipeList: "Recipes",
  weekPlan: (date) => `Plan for the week of ${date}`,
  mealPrep: (title, day, time) => `Meal prep: ${title} (${day}, ${time})`,
  meals: { breakfast: "breakfast", lunch: "lunch", dinner: "dinner", snack: "snack" },
  emptyPlan: "Nothing is planned yet.",
  weekDraft: (date) => `A draft of the week of ${date}`,
  weekDraftHint: "Nothing is saved yet. Open the chat in the app to save the Recipes and fill the week.",
  shoppingList: "Shopping list",
  emptyShoppingList: "The shopping list is empty.",
  products: "Silpo products",
  outOfStock: "out of stock",
  cartUnits: { kg: "kg", pcs: "pcs" },
  cartCard: (added, removed, changed) =>
    `Silpo cart: ${added.toString()} added, ${removed.toString()} removed, ${changed.toString()} changed`,
  noteCard: (text) => `Kitchen note saved: ${text}`,
  pantryChanged: "Pantry updated",
  pantryContents: "Pantry",
  pantryEmpty: "The Pantry is empty.",
  pantryKinds: { added: "Added", used: "Used", set: "Changed", removed: "Removed" },
  pantryPlaces: { fridge: "Fridge", freezer: "Freezer", pantry: "Cupboard", spices: "Spices" },
  stapleLevels: { onHand: "on hand", low: "low", out: "out" },
  pantryShort: (amount) => `${amount} more was used than there was`,
  importCard: "An import has started.",
  emptyAnswer: "Done."
}

const uk: Messages = {
  help: "Надішліть посилання на YouTube чи Instagram Reel або фото рецепта, і я його імпортую. В особистому чаті зі мною можна просто розмовляти.\n\nУ групах: /recipe <посилання>, /ask <запитання>, згадайте мене або відповідайте на мої повідомлення.\n\n/reset — почати розмову спочатку\n/unlink — відв’язати цей Telegram від refood",
  linkPrompt:
    "Ваш Telegram ще не прив’язано до refood. Щоб прив’язати, натисніть «Прив’язати Telegram», увійдіть і підтвердьте. Кнопка діє один раз, 10 хвилин і лише для цього Telegram, тому не пересилайте це повідомлення.\n\n«Під’єднання» — ваші прив’язані облікові записи в застосунку.",
  linkButton: "Прив’язати Telegram",
  connectionsButton: "Під’єднання",
  somethingWrong:
    "У мене щось пішло не так. Спробуйте ще раз за хвилину. Прив’язані облікові записи — у розділі «Під’єднання» в застосунку.",
  unsupported: "Я читаю текст, посилання та фото рецептів. Надішліть щось із цього.",
  linkSentPrivately: "Спершу прив’яжіть обліковий запис refood. Посилання вже в особистому чаті.",
  linkOpenPrivately: (deepLink) =>
    `Спершу прив’яжіть обліковий запис refood. Відкрийте особистий чат зі мною і натисніть «Почати»: ${deepLink}`,
  linked: "Обліковий запис refood прив’язано. Надішліть посилання на рецепт або запитання.",
  alreadyLinked: "Цей Telegram уже прив’язано. Щоб відв’язати, надішліть /unlink.",
  unlinked: "Відв’язано. Я більше не можу діяти від вашого імені.",
  needHousehold: "Спершу створіть домогосподарство або приєднайтеся до нього у вебзастосунку refood.",
  reset: "Розмову почато спочатку.",
  busy: "Я ще працюю над попередніми повідомленнями. Спробуйте трохи згодом.",
  cancelled: "Скасовано.",
  missingLink: "Після /recipe надішліть одне посилання на YouTube, Instagram чи сторінку рецепта.",
  missingQuestion: "Напишіть запитання після /ask.",
  thinking: "Думаю…",
  progress: (done, total) => `Продуктів у кошику: ${String(done)} з ${String(total)}`,
  assistantUnavailable: "Шеф зараз недоступний. Спробуйте пізніше.",
  agentFailed: {
    threadNotFound: "Ця розмова зникла. Надішліть /reset, щоб почати спочатку.",
    ...modelFailureTexts("uk"),
    quotaExhausted: aiLimitText("uk"),
    ...turnRefusalTexts("uk"),
    replyIncomplete: "Відповідь обірвалася. Запитайте ще раз.",
    storageUnavailable: "Не вдалося отримати ваші дані refood. Спробуйте ще раз.",
    timedOut: "Це тривало надто довго. Спробуйте ще раз.",
    actionFailed: "Цю зміну не вдалося внести.",
    photoGone: "Фото не надійшло. Надішліть його ще раз.",
    threadBusy: "Я ще відповідаю на ваше попереднє повідомлення. Надішліть це ще раз, коли я закінчу.",
    messageRepeated: "Я вже відповів на це повідомлення."
  },
  stage: {
    Validating: "Перевіряю посилання",
    ReadingSource: "Читаю джерело",
    Downloading: "Завантажую відео",
    SamplingFrames: "Вибираю кадри",
    Extracting: "Записую рецепт",
    Grounding: "Заповнюю прогалини"
  },
  step: (number, total, label) => `Крок ${number.toString()} з ${total.toString()} — ${label}…`,
  importFailed: {
    ...importOutageTexts("uk"),
    unsupportedSource: "З цього джерела імпортувати не можна.",
    sourceUnavailable:
      "За цим посиланням немає чого прочитати. Можливо, воно приватне або видалене. Перевірте посилання.",
    tooLarge: "Завеликий файл для імпорту.",
    tooLong: "Відео задовге для імпорту.",
    noRecipeFound: "Рецепта там не знайдено.",
    modelUnavailable: "Не вдалося прочитати цей рецепт. Вставте його текст або надішліть фото.",
    timedOut: "Імпорт тривав надто довго. Спробуйте ще раз.",
    cancelled: "Скасовано."
  },
  videoLimit: (minutes, seconds) =>
    `Можна щонайбільше ${[minutes > 0 ? `${minutes.toString()} хв` : "", seconds > 0 ? `${seconds.toString()} с` : ""].filter(Boolean).join(" ")}.`,
  deliveryFailed: "Рецепт прочитано, але надіслати його сюди не вдалося.",
  saved: "Збережено у ваші рецепти.",
  notSavedServings: "Не збережено: кількість порцій невідома.",
  servings: (count) => `Порцій: ${count.toString()}`,
  energy: (figure) => `${figure} ккал на людину`,
  notCounted: (count) => `не враховано інгредієнтів: ${count.toString()}`,
  ingredients: "Інгредієнти",
  method: "Приготування",
  estimate: "оцінка",
  fromFrame: "з відео",
  fromPhoto: "з фото",
  grounded: (title) => `Прогалини заповнено зі схожого рецепта з каталогу: ${title}`,
  source: "Джерело",
  shortened: "Скорочено, щоб уміститися в Telegram.",
  undo: "Скасувати",
  apply: (tool) => `Застосувати: ${actionsUk.get(tool) ?? "запропоновану зміну"}`,
  cartProposed: "Пропозиція для кошика Сільпо, ще нічого не змінено:",
  cartRemove: (product) => `прибрати «${product}»`,
  cartAdd: (product) => `додати «${product}»`,
  cartPieces: (amount) => `${amount} шт.`,
  cartKilos: (amount) => `${amount} кг`,
  cartPerKg: (price) => `${price} за кг`,
  cartWas: (amount) => `було ${amount}`,
  cartAtLeast: (amount) => `щонайменше ${amount}`,
  cartUnchanged: (amount) => `${amount}, без змін`,
  cartTotal: (sum) => `Орієнтовна сума за ці товари: ≈ ${sum}, за цінами на момент пропозиції.`,
  cartUnpriced: (count) => `Без ціни, не враховано: ${String(count)}.`,
  cartUnnamed:
    "У запропонованій зміні кошика Сільпо є товар без назви, тому застосувати її не можна. Попросіть мене знайти товари ще раз.",
  expiredAction: "Ця кнопка вже не діє.",
  undone: {
    undone: "Скасовано.",
    alreadyUndone: "Уже скасовано.",
    changedSince: "Не скасовано: відтоді щось змінилося.",
    windowPassed: "Не скасовано: час для скасування минув.",
    notFound: "Нема чого скасовувати.",
    cartNotRestored: "Скасовано в refood. Кошик Сільпо відновити не вдалося: перевірте його в Сільпо."
  },
  units: {
    g: "г",
    kg: "кг",
    ml: "мл",
    l: "л",
    tsp: "ч. л.",
    tbsp: "ст. л.",
    cup: "чашка",
    glass: "склянка",
    piece: "шт."
  },
  minutes: (count) => `${count.toString()} хв`,
  prepTime: (time) => `Підготовка ${time}`,
  cookTime: (time) => `Приготування ${time}`,
  totalTime: (time) => `Разом ${time}`,
  equipment: (list) => `Посуд і прилади: ${list}`,
  tips: "Поради",
  storage: "Зберігання й розігрівання",
  optional: "за бажанням",
  substitutes: (list) => `або: ${list}`,
  asWritten: (words) => `у джерелі: ${words}`,
  inStep: (list) => `Для цього кроку: ${list}`,
  doneWhen: (sign) => `Готовність: ${sign}`,
  hob: {
    low: "малий вогонь",
    mediumLow: "помірно малий вогонь",
    medium: "середній вогонь",
    mediumHigh: "помірно сильний вогонь",
    high: "сильний вогонь"
  },
  oven: (celsius) => `духовка ${celsius.toString()} °C`,
  airFryer: (celsius) => `аерогриль ${celsius.toString()} °C`,
  photoCredit: (credit) => `Фото: ${credit}`,
  save: "Зберегти рецепт",
  recipeList: "Рецепти",
  weekPlan: (date) => `План на тиждень від ${date}`,
  mealPrep: (title, day, time) => `Готування наперед: ${title} (${day}, ${time})`,
  meals: { breakfast: "сніданок", lunch: "обід", dinner: "вечеря", snack: "перекус" },
  emptyPlan: "Ще нічого не заплановано.",
  weekDraft: (date) => `Чернетка тижня від ${date}`,
  weekDraftHint: "Поки нічого не збережено. Відкрийте чат у застосунку, щоб зберегти рецепти й заповнити тиждень.",
  shoppingList: "Список покупок",
  emptyShoppingList: "Список покупок порожній.",
  products: "Товари із Сільпо",
  outOfStock: "немає в наявності",
  cartUnits: { kg: "кг", pcs: "шт." },
  cartCard: (added, removed, changed) =>
    `Кошик Сільпо: додано ${added.toString()}, прибрано ${removed.toString()}, змінено ${changed.toString()}`,
  noteCard: (text) => `Кухонну нотатку збережено: ${text}`,
  pantryChanged: "Комору оновлено",
  pantryContents: "Комора",
  pantryEmpty: "Комора порожня.",
  pantryKinds: { added: "Додано", used: "Використано", set: "Змінено", removed: "Прибрано" },
  pantryPlaces: { fridge: "Холодильник", freezer: "Морозилка", pantry: "Шафа", spices: "Спеції" },
  stapleLevels: { onHand: "є", low: "закінчується", out: "немає" },
  pantryShort: (amount) => `використано на ${amount} більше, ніж було`,
  importCard: "Імпорт розпочато.",
  emptyAnswer: "Готово."
}

export const messages: Readonly<Record<Locale, Messages>> = { en, uk }

/** What a Member reads when the assistant could not serve them: the model's fault, or else refood's. */
export const assistantFailure = (failure: ServiceCause | undefined, locale: Locale): string =>
  failure === undefined ? messages[locale].assistantUnavailable : outageText("model", failure, locale)
