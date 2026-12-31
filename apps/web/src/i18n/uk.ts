import type { Dictionary } from "./dictionary.ts"
import { kitchenUk } from "./kitchen.uk.ts"
import { countOf, formatDate } from "./plural.ts"

export const uk: Dictionary = {
  appName: "refood",
  tabs: { chat: "Чат", recipes: "Рецепти", plan: "План", profile: "Профіль" },
  tabBarLabel: "Основні розділи",
  close: "Закрити",
  tryAgain: "Спробувати ще раз",
  loading: "Завантаження",
  routeError: {
    title: "Не вдалося відкрити сторінку",
    hint: "Перевірте з'єднання й перезавантажте застосунок.",
    reload: "Перезавантажити"
  },
  signIn: {
    tagline: "Плануйте тиждень, зберігайте рецепти й збирайте кошик Сільпо разом зі своїм домогосподарством.",
    button: "Увійти",
    checking: "Перевіряємо, чи ви ввійшли",
    failedTitle: "Не вдалося з'єднатися з refood",
    failedHint: "Перевірте з'єднання і спробуйте ще раз."
  },
  chat: {
    title: "Шеф",
    emptyTitle: "Що готуємо сьогодні?",
    emptyHint: "Скоро тут можна буде попросити шефа скласти план страв або змінити рецепт."
  },
  recipes: {
    title: "Рецепти",
    emptyTitle: "Рецептів поки немає",
    emptyHint: "Тут з'являться рецепти, які ви додасте або імпортуєте."
  },
  kitchen: kitchenUk,
  plan: {
    title: "План на тиждень",
    emptyTitle: "Тиждень ще не сплановано",
    emptyHint: "Тут з'являться страви вашого домогосподарства на тиждень."
  },
  profile: {
    title: "Профіль",
    householdLine: (name, members) =>
      `${name} · ${countOf("uk", members, { one: "учасник", few: "учасники", many: "учасників", other: "учасника" })}`,
    noHouseholdLine: "Ще без домогосподарства",
    appearance: "Вигляд",
    theme: "Тема",
    themes: { light: "Світла", dark: "Темна", pink: "Рожева" },
    language: "Мова",
    household: "Домогосподарство",
    householdFailed: "Не вдалося завантажити домогосподарство.",
    householdEmptyTitle: "Створіть домогосподарство",
    householdEmptyHint:
      "Домогосподарство разом планує, купує продукти й готує. Створіть своє або відкрийте запрошення, яке вам надіслали.",
    householdName: "Назва домогосподарства",
    createHousehold: "Створити",
    createFailed: "Не вдалося створити домогосподарство. Спробуйте ще раз.",
    alreadyInHousehold: "Ви вже належите до домогосподарства.",
    you: "Ви",
    invite: "Запросити учасника",
    inviteTitle: (household) => `Запрошення до «${household}»`,
    // A Ukrainian date ends in "р.", which already closes the sentence.
    inviteHint: (household, expires) =>
      `За цим посиланням можна один раз приєднатися до «${household}» до ${formatDate("uk", expires)}`.replace(
        /\.?$/,
        "."
      ),
    inviteFailed: "Не вдалося створити запрошення. Спробуйте ще раз.",
    inviteLink: "Посилання-запрошення",
    copyLink: "Скопіювати посилання",
    linkCopied: "Посилання скопійовано",
    copyFailed: "Не вдалося скопіювати. Виділіть посилання і скопіюйте його самі.",
    targets: "Цілі",
    targetsEmpty: "Цілей поки немає",
    targetsHint: "Калорії чи білки на день або бюджет на тиждень для домогосподарства.",
    kitchenNotes: "Нотатки кухні",
    kitchenNotesEmpty: "Нотаток поки немає",
    kitchenNotesHint: "Розкажіть шефу в чаті щось незмінне про вашу кухню, і це з'явиться тут.",
    connections: "Під'єднання",
    silpo: "Сільпо",
    silpoNotConnected: "Не під'єднано",
    mcpClients: "MCP-клієнти",
    mcpClientsNone: "Жодного не під'єднано",
    telegram: "Telegram",
    telegramNotLinked: "Не прив'язано",
    signOut: "Вийти",
    signOutFailed: "Не вдалося вийти. Спробуйте ще раз."
  }
}
