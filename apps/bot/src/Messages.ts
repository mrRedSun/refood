import type { ImportFailure, ImportStage, Locale } from "@refood/domain"
import type { AgentFailure } from "./Ports.ts"
import type { UndoOutcome } from "./Ports.ts"

type StageName = Exclude<ImportStage["_tag"], "Completed" | "NeedsInput" | "Failed">

/** Every sentence the bot says, in both languages. Texts are plain: the sender escapes them. */
export interface Messages {
  readonly help: string
  readonly linkPrompt: (url: string) => string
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
  readonly assistantUnavailable: string
  readonly agentFailed: Readonly<Record<AgentFailure, string>>
  readonly stage: Readonly<Record<StageName, string>>
  readonly step: (number: number, total: number, label: string) => string
  readonly importFailed: Readonly<Record<ImportFailure, string>>
  readonly deliveryFailed: string
  readonly saved: string
  readonly notSavedServings: string
  readonly servings: (count: number) => string
  readonly ingredients: string
  readonly method: string
  readonly estimate: string
  readonly fromFrame: string
  readonly fromPhoto: string
  readonly grounded: (title: string) => string
  readonly source: string
  readonly shortened: string
  readonly undo: string
  readonly apply: (tool: string) => string
  readonly expiredAction: string
  readonly undone: Readonly<Record<UndoOutcome, string>>
  readonly recipeCard: (title: string) => string
  readonly cartCard: (added: number, removed: number, changed: number) => string
  readonly noteCard: (text: string) => string
  readonly importCard: string
  readonly emptyAnswer: string
}

const en: Messages = {
  help: "Send a YouTube or Instagram Reel link, or a photo of a recipe, and I will import it. In a private chat you can also just talk to me.\n\nIn groups use /recipe <link>, /ask <question>, mention me or reply to me.\n\n/reset — start the conversation over\n/unlink — disconnect this Telegram account from refood",
  linkPrompt: (url) =>
    `To use me, link your refood account. Open this link, sign in and confirm. It works once, for 10 minutes, and only for this Telegram account. Do not forward it.\n\n${url}`,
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
  assistantUnavailable: "The assistant is unavailable right now. Please try again later.",
  agentFailed: {
    threadNotFound: "This conversation is gone. Send /reset to start over.",
    modelUnavailable: "The assistant is unavailable right now. Please try again later.",
    quotaExhausted: "The assistant has reached its limit for now. Please try again later.",
    toolsUnavailable: "I could not reach your refood data. Please try again.",
    storageUnavailable: "I could not reach your refood data. Please try again.",
    stepLimit: "That took too many steps. Try asking for less at once.",
    tokenLimit: "That was too long. Try asking for less at once.",
    timedOut: "That took too long. Please try again.",
    actionFailed: "That change did not work."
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
    unsupportedSource: "I cannot import from that source.",
    sourceUnavailable: "I could not read it. It may be private or removed.",
    tooLarge: "It is too large to import.",
    tooLong: "The video is too long to import.",
    noRecipeFound: "I found no recipe there.",
    modelUnavailable: "The recipe reader is unavailable right now. Please try again later.",
    timedOut: "The import took too long. Please try again.",
    cancelled: "Cancelled."
  },
  deliveryFailed: "The recipe was read, but I could not send it here.",
  saved: "Saved to your recipes.",
  notSavedServings: "Not saved: the number of servings is unknown.",
  servings: (count) => `Servings: ${count.toString()}`,
  ingredients: "Ingredients",
  method: "Method",
  estimate: "estimate",
  fromFrame: "read from the video",
  fromPhoto: "read from the photo",
  grounded: (title) => `Gaps filled from a similar catalogue recipe: ${title}`,
  source: "Source",
  shortened: "Shortened to fit Telegram.",
  undo: "Undo",
  apply: (tool) => `Apply: ${tool}`,
  expiredAction: "This button is no longer active.",
  undone: {
    undone: "Undone.",
    alreadyUndone: "Already undone.",
    changedSince: "Not undone: something changed since.",
    windowPassed: "Not undone: the undo window has passed.",
    notFound: "There is nothing to undo.",
    cartNotRestored: "Undone in refood. The Silpo cart could not be restored: check it in Silpo."
  },
  recipeCard: (title) => `Recipe: ${title}`,
  cartCard: (added, removed, changed) =>
    `Silpo cart: ${added.toString()} added, ${removed.toString()} removed, ${changed.toString()} changed`,
  noteCard: (text) => `Kitchen note saved: ${text}`,
  importCard: "An import has started.",
  emptyAnswer: "Done."
}

const uk: Messages = {
  help: "Надішліть посилання на YouTube чи Instagram Reel або фото рецепта, і я його імпортую. В особистому чаті зі мною можна просто розмовляти.\n\nУ групах: /recipe <посилання>, /ask <питання>, згадайте мене або відповідайте на мої повідомлення.\n\n/reset — почати розмову спочатку\n/unlink — відключити цей Telegram від refood",
  linkPrompt: (url) =>
    `Щоб користуватися ботом, підключіть свій обліковий запис refood. Відкрийте посилання, увійдіть і підтвердьте. Воно діє один раз, 10 хвилин і лише для цього Telegram. Не пересилайте його.\n\n${url}`,
  linkSentPrivately: "Спершу підключіть обліковий запис refood. Я надіслав посилання в особистий чат.",
  linkOpenPrivately: (deepLink) =>
    `Спершу підключіть обліковий запис refood. Відкрийте особистий чат зі мною і натисніть «Почати»: ${deepLink}`,
  linked: "Обліковий запис refood підключено. Надішліть посилання на рецепт або запитання.",
  alreadyLinked: "Цей Telegram уже підключено. Щоб відключити, надішліть /unlink.",
  unlinked: "Відключено. Я більше не можу діяти від вашого імені.",
  needHousehold: "Спершу створіть домогосподарство або приєднайтеся до нього у вебзастосунку refood.",
  reset: "Розмову почато спочатку.",
  busy: "Я ще працюю над попередніми повідомленнями. Спробуйте трохи згодом.",
  cancelled: "Скасовано.",
  missingLink: "Після /recipe надішліть одне посилання на YouTube, Instagram чи сторінку рецепта.",
  missingQuestion: "Напишіть запитання після /ask.",
  thinking: "Думаю…",
  assistantUnavailable: "Помічник зараз недоступний. Спробуйте пізніше.",
  agentFailed: {
    threadNotFound: "Ця розмова зникла. Надішліть /reset, щоб почати спочатку.",
    modelUnavailable: "Помічник зараз недоступний. Спробуйте пізніше.",
    quotaExhausted: "Помічник вичерпав ліміт. Спробуйте пізніше.",
    toolsUnavailable: "Не вдалося отримати ваші дані refood. Спробуйте ще раз.",
    storageUnavailable: "Не вдалося отримати ваші дані refood. Спробуйте ще раз.",
    stepLimit: "Забагато кроків. Попросіть менше за один раз.",
    tokenLimit: "Задовгий запит. Попросіть менше за один раз.",
    timedOut: "Це тривало надто довго. Спробуйте ще раз.",
    actionFailed: "Цю зміну не вдалося внести."
  },
  stage: {
    Validating: "Перевіряю посилання",
    ReadingSource: "Читаю джерело",
    Downloading: "Завантажую відео",
    SamplingFrames: "Вибираю кадри",
    Extracting: "Записую рецепт",
    Grounding: "Заповнюю прогалини"
  },
  step: (number, total, label) => `Крок ${number.toString()}/${total.toString()} — ${label}…`,
  importFailed: {
    unsupportedSource: "З цього джерела імпортувати не можна.",
    sourceUnavailable: "Не вдалося прочитати. Можливо, воно приватне або видалене.",
    tooLarge: "Завеликий файл для імпорту.",
    tooLong: "Відео задовге для імпорту.",
    noRecipeFound: "Рецепта там не знайдено.",
    modelUnavailable: "Читач рецептів зараз недоступний. Спробуйте пізніше.",
    timedOut: "Імпорт тривав надто довго. Спробуйте ще раз.",
    cancelled: "Скасовано."
  },
  deliveryFailed: "Рецепт прочитано, але надіслати його сюди не вдалося.",
  saved: "Збережено у ваші рецепти.",
  notSavedServings: "Не збережено: кількість порцій невідома.",
  servings: (count) => `Порцій: ${count.toString()}`,
  ingredients: "Інгредієнти",
  method: "Приготування",
  estimate: "оцінка",
  fromFrame: "з відео",
  fromPhoto: "з фото",
  grounded: (title) => `Прогалини заповнено зі схожого рецепта з каталогу: ${title}`,
  source: "Джерело",
  shortened: "Скорочено, щоб уміститися в Telegram.",
  undo: "Скасувати",
  apply: (tool) => `Застосувати: ${tool}`,
  expiredAction: "Ця кнопка вже не діє.",
  undone: {
    undone: "Скасовано.",
    alreadyUndone: "Уже скасовано.",
    changedSince: "Не скасовано: відтоді щось змінилося.",
    windowPassed: "Не скасовано: час для скасування минув.",
    notFound: "Нема чого скасовувати.",
    cartNotRestored: "Скасовано в refood. Кошик Silpo відновити не вдалося: перевірте його в Silpo."
  },
  recipeCard: (title) => `Рецепт: ${title}`,
  cartCard: (added, removed, changed) =>
    `Кошик Silpo: додано ${added.toString()}, прибрано ${removed.toString()}, змінено ${changed.toString()}`,
  noteCard: (text) => `Кухонну нотатку збережено: ${text}`,
  importCard: "Імпорт розпочато.",
  emptyAnswer: "Готово."
}

export const messages: Readonly<Record<Locale, Messages>> = { en, uk }
