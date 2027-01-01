import type { ChangeKind, ThemeName, TimerLabels } from "../src/index.ts"

/**
 * The prototype's own en/uk dictionaries. Components receive every string from here; `uk` is typed
 * as a `Dictionary`, so a key missing from either language fails the typecheck.
 */
export const locales = ["uk", "en"] as const
export type Locale = (typeof locales)[number]

export type Localized = Readonly<Record<Locale, string>>

interface PluralForms {
  readonly one: string
  readonly few?: string
  readonly many?: string
  readonly other: string
}

const plural = (locale: Locale, count: number, forms: PluralForms): string => {
  const rule = new Intl.PluralRules(locale).select(count)
  const word =
    rule === "one"
      ? forms.one
      : rule === "few"
        ? (forms.few ?? forms.other)
        : rule === "many"
          ? (forms.many ?? forms.other)
          : forms.other
  return `${new Intl.NumberFormat(locale).format(count)} ${word}`
}

export interface Dictionary {
  readonly tabs: { readonly chat: string; readonly recipes: string; readonly plan: string; readonly profile: string }
  readonly tabBarLabel: string
  readonly close: string
  readonly appearance: {
    readonly open: string
    readonly title: string
    readonly theme: string
    readonly themes: Readonly<Record<ThemeName, string>>
    readonly language: string
  }
  readonly chat: {
    readonly title: string
    readonly newChat: string
    readonly composerLabel: string
    readonly placeholder: string
    readonly send: string
    readonly stop: string
    readonly attach: string
    readonly changeKinds: Readonly<Record<ChangeKind, string>>
    readonly undo: string
    readonly undone: string
    readonly undoneToast: string
    readonly cannedReply: string
    readonly emptyTitle: string
  }
  readonly recipes: {
    readonly title: string
    readonly add: string
    readonly search: string
    readonly filters: { readonly quick: string; readonly vegetarian: string; readonly batch: string }
    readonly minutes: (count: number) => string
    readonly servings: (count: number) => string
    readonly ingredients: string
    readonly steps: string
    readonly fewer: string
    readonly more: string
    readonly startCooking: string
    readonly empty: string
    readonly emptyHint: string
    readonly clearFilters: string
  }
  readonly cooking: {
    readonly exit: string
    readonly step: (index: number, total: number) => string
    readonly previous: string
    readonly next: string
    readonly finish: string
    readonly timer: TimerLabels
  }
  readonly plan: {
    readonly title: string
    readonly meals: { readonly breakfast: string; readonly lunch: string; readonly dinner: string }
    readonly addDish: string
    readonly emptySlot: string
    readonly batchPrep: string
    readonly shoppingList: (count: number) => string
    readonly shoppingTitle: string
    readonly fillCart: string
    readonly noCheckout: string
    readonly cartFilled: (count: number) => string
    readonly cartRestored: string
    readonly undo: string
  }
  readonly profile: {
    readonly title: string
    readonly householdLine: (name: string, members: number) => string
    readonly targets: string
    readonly dailyTarget: string
    readonly dailyTargetLine: (kcal: number, proteinGrams: number) => string
    readonly household: string
    readonly invite: string
    readonly kitchenNotes: string
    readonly kitchenNotesHint: string
    readonly connections: string
    readonly silpo: string
    readonly silpoConnected: string
    readonly mcpClients: string
    readonly mcpClientsLine: (count: number) => string
    readonly timerNotifications: string
    readonly signOut: string
  }
}

export const uk: Dictionary = {
  tabs: { chat: "Чат", recipes: "Рецепти", plan: "План", profile: "Профіль" },
  tabBarLabel: "Основні розділи",
  close: "Закрити",
  appearance: {
    open: "Тема і мова",
    title: "Вигляд",
    theme: "Тема",
    themes: { light: "Світла", dark: "Темна", pink: "Рожева", "pink-dark": "Темно-рожева" },
    language: "Мова"
  },
  chat: {
    title: "Шеф",
    newChat: "Нова розмова",
    composerLabel: "Повідомлення для шефа",
    placeholder: "Запитайте про страву або план",
    send: "Надіслати",
    stop: "Зупинити відповідь",
    attach: "Додати фото або посилання",
    changeKinds: { added: "Додано", removed: "Вилучено", changed: "Змінено" },
    undo: "Скасувати",
    undone: "Скасовано",
    undoneToast: "Зміни скасовано",
    cannedReply:
      "Можу запропонувати гречку з грибами: 25 хвилин, одна каструля, і на завтра лишиться порція на обід. Додати її в план на четвер?",
    emptyTitle: "Що готуємо сьогодні?"
  },
  recipes: {
    title: "Рецепти",
    add: "Додати рецепт",
    search: "Пошук рецептів",
    filters: { quick: "До 30 хв", vegetarian: "Без м'яса", batch: "Для заготовок" },
    minutes: (count) => `${new Intl.NumberFormat("uk").format(count)} хв`,
    servings: (count) => plural("uk", count, { one: "порція", few: "порції", many: "порцій", other: "порції" }),
    ingredients: "Інгредієнти",
    steps: "Приготування",
    fewer: "Менше порцій",
    more: "Більше порцій",
    startCooking: "Почати готувати",
    empty: "Нічого не знайшлося",
    emptyHint: "Спробуйте іншу назву або приберіть фільтри.",
    clearFilters: "Прибрати фільтри"
  },
  cooking: {
    exit: "Завершити готування",
    step: (index, total) => `Крок ${String(index)} з ${String(total)}`,
    previous: "Попередній крок",
    next: "Наступний крок",
    finish: "Готово",
    timer: {
      start: "Запустити таймер",
      pause: "Пауза",
      resume: "Продовжити",
      reset: "Скинути таймер",
      done: "Час вийшов"
    }
  },
  plan: {
    title: "План на тиждень",
    meals: { breakfast: "Сніданок", lunch: "Обід", dinner: "Вечеря" },
    addDish: "Додати страву",
    emptySlot: "Ще не вирішили",
    batchPrep: "Заготовки на неділю",
    shoppingList: (count) =>
      `Список покупок · ${plural("uk", count, { one: "продукт", few: "продукти", many: "продуктів", other: "продукту" })}`,
    shoppingTitle: "Список покупок",
    fillCart: "Додати в кошик Сільпо",
    noCheckout: "Замовлення ви оформлюєте самі, у застосунку Сільпо.",
    cartFilled: (count) =>
      `У кошику Сільпо ${plural("uk", count, { one: "новий товар", few: "нові товари", many: "нових товарів", other: "нового товару" })}`,
    cartRestored: "Кошик повернуто до попереднього стану",
    undo: "Скасувати"
  },
  profile: {
    title: "Профіль",
    householdLine: (name, members) =>
      `${name} · ${plural("uk", members, { one: "учасник", few: "учасники", many: "учасників", other: "учасника" })}`,
    targets: "Цілі",
    dailyTarget: "На день",
    dailyTargetLine: (kcal, protein) =>
      `${new Intl.NumberFormat("uk").format(kcal)} ккал · білки ${new Intl.NumberFormat("uk").format(protein)} г`,
    household: "Домогосподарство",
    invite: "Запросити учасника",
    kitchenNotes: "Нотатки кухні",
    kitchenNotesHint: "Шеф враховує їх у кожній пропозиції.",
    connections: "Під'єднання",
    silpo: "Сільпо",
    silpoConnected: "Під'єднано · лише кошик",
    mcpClients: "MCP-клієнти",
    mcpClientsLine: (count) =>
      plural("uk", count, { one: "клієнт", few: "клієнти", many: "клієнтів", other: "клієнта" }),
    timerNotifications: "Сповіщення таймерів",
    signOut: "Вийти"
  }
}

export const en: Dictionary = {
  tabs: { chat: "Chat", recipes: "Recipes", plan: "Plan", profile: "Profile" },
  tabBarLabel: "Main sections",
  close: "Close",
  appearance: {
    open: "Theme and language",
    title: "Appearance",
    theme: "Theme",
    themes: { light: "Light", dark: "Dark", pink: "Pretty Pink", "pink-dark": "Midnight Pink" },
    language: "Language"
  },
  chat: {
    title: "Chef",
    newChat: "New chat",
    composerLabel: "Message to the chef",
    placeholder: "Ask about a dish or your plan",
    send: "Send",
    stop: "Stop the reply",
    attach: "Add a photo or link",
    changeKinds: { added: "Added", removed: "Removed", changed: "Changed" },
    undo: "Undo",
    undone: "Undone",
    undoneToast: "Changes undone",
    cannedReply:
      "How about buckwheat with mushrooms: 25 minutes, one pot, and a portion left over for tomorrow's lunch. Shall I add it to Thursday?",
    emptyTitle: "What are we cooking today?"
  },
  recipes: {
    title: "Recipes",
    add: "Add a recipe",
    search: "Search recipes",
    filters: { quick: "Under 30 min", vegetarian: "Meat-free", batch: "Batch prep" },
    minutes: (count) => `${new Intl.NumberFormat("en").format(count)} min`,
    servings: (count) => plural("en", count, { one: "serving", other: "servings" }),
    ingredients: "Ingredients",
    steps: "Method",
    fewer: "Fewer servings",
    more: "More servings",
    startCooking: "Start cooking",
    empty: "Nothing found",
    emptyHint: "Try another name, or clear the filters.",
    clearFilters: "Clear filters"
  },
  cooking: {
    exit: "Stop cooking",
    step: (index, total) => `Step ${String(index)} of ${String(total)}`,
    previous: "Previous step",
    next: "Next step",
    finish: "Done",
    timer: { start: "Start timer", pause: "Pause", resume: "Resume", reset: "Reset timer", done: "Time's up" }
  },
  plan: {
    title: "This week",
    meals: { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner" },
    addDish: "Add a dish",
    emptySlot: "Not decided yet",
    batchPrep: "Sunday batch prep",
    shoppingList: (count) => `Shopping list · ${plural("en", count, { one: "item", other: "items" })}`,
    shoppingTitle: "Shopping list",
    fillCart: "Add to Silpo cart",
    noCheckout: "You place the order yourself, in the Silpo app.",
    cartFilled: (count) => `${plural("en", count, { one: "item", other: "items" })} added to your Silpo cart`,
    cartRestored: "Cart put back as it was",
    undo: "Undo"
  },
  profile: {
    title: "Profile",
    householdLine: (name, members) => `${name} · ${plural("en", members, { one: "member", other: "members" })}`,
    targets: "Targets",
    dailyTarget: "Per day",
    dailyTargetLine: (kcal, protein) =>
      `${new Intl.NumberFormat("en").format(kcal)} kcal · protein ${new Intl.NumberFormat("en").format(protein)} g`,
    household: "Household",
    invite: "Invite a member",
    kitchenNotes: "Kitchen notes",
    kitchenNotesHint: "The chef takes these into account in every suggestion.",
    connections: "Connections",
    silpo: "Silpo",
    silpoConnected: "Connected · cart only",
    mcpClients: "MCP clients",
    mcpClientsLine: (count) => plural("en", count, { one: "client", other: "clients" }),
    timerNotifications: "Timer notifications",
    signOut: "Sign out"
  }
}

export const dictionaries: Readonly<Record<Locale, Dictionary>> = { uk, en }
