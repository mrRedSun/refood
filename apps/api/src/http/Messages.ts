import type { Locale, McpScope, TokenRefusal } from "@refood/domain"

/** One page's heading and text. */
export interface PageText {
  readonly title: string
  readonly body: string
}

/** Every sentence the api's own pages show, whole, in both languages. */
export interface Messages {
  readonly inviteConfirm: (household: string, inviter: string) => PageText
  readonly join: string
  readonly notNow: string
  readonly inviteNotFound: PageText
  readonly inviteRefused: Readonly<Record<TokenRefusal, PageText>>
  readonly alreadyInHousehold: PageText
  readonly telegramConfirm: (account: string) => PageText
  readonly telegramLink: string
  readonly telegramLinked: (account: string) => PageText
  readonly telegramNotFound: PageText
  readonly telegramRefused: Readonly<Record<TokenRefusal, PageText>>
  readonly telegramAlreadyLinked: PageText
  readonly signInFailed: PageText
  readonly signInUnavailable: PageText
  readonly tryAgain: string
  readonly openRefood: string
  readonly clientRefused: PageText
  readonly consentExpired: PageText
  readonly consent: {
    readonly title: string
    readonly heading: (client: string) => string
    readonly identifiedBy: string
    readonly registered: string
    readonly returnsTo: string
    readonly allow: string
    readonly deny: string
    readonly scopes: Readonly<Record<McpScope, string>>
  }
  readonly legalLinks: {
    readonly privacy: string
    readonly terms: string
  }
}

const en: Messages = {
  inviteConfirm: (household, inviter) => ({
    title: `Join ${household}?`,
    body: `${inviter} invited you to join the household ${household} on refood. Its members share Recipes, weekly plans, kitchen notes and the shopping list.`
  }),
  join: "Join",
  notNow: "Not now",
  inviteNotFound: {
    title: "This invite link does not work",
    body: "Check that you opened the whole link, or ask for a new invite."
  },
  inviteRefused: {
    Used: { title: "This invite was already used", body: "Each invite works once. Ask for a new one." },
    Expired: { title: "This invite has expired", body: "Ask for a new one." },
    Revoked: { title: "This invite was withdrawn", body: "The person who sent it withdrew it. Ask for a new one." }
  },
  alreadyInHousehold: {
    title: "You already belong to a household",
    body: "To join another one, leave your current household in Profile first."
  },
  telegramConfirm: (account) => ({
    title: `Link Telegram ${account}?`,
    body: `The Telegram account ${account} will be able to act as you on refood: read and change your household's Recipes, weekly plans, kitchen notes and shopping list, and chat with the assistant as you. Link it only if this account is yours and you asked the bot for this link yourself.`
  }),
  telegramLink: "Link this account",
  telegramLinked: (account) => ({
    title: "Telegram linked",
    body: `${account} is now linked to you. To undo this, send /unlink to the bot.`
  }),
  telegramNotFound: {
    title: "This link does not work",
    body: "Send /link to the refood bot to get a new one."
  },
  telegramRefused: {
    Used: { title: "This link was already used", body: "Each link works once. Send /link to the bot for a new one." },
    Expired: { title: "This link has expired", body: "Send /link to the bot for a new one." },
    Revoked: { title: "This link was withdrawn", body: "Send /link to the bot for a new one." }
  },
  telegramAlreadyLinked: {
    title: "This Telegram account is already linked",
    body: "Send /unlink to the bot from that account first."
  },
  signInFailed: { title: "Signing in did not work", body: "Please try again." },
  signInUnavailable: {
    title: "Signing in is unavailable right now",
    body: "The sign-in service did not answer. Please try again in a few minutes."
  },
  tryAgain: "Try again",
  openRefood: "Open refood",
  clientRefused: {
    title: "This app cannot connect",
    body: "Its identity or return address could not be verified. Nothing was shared with it."
  },
  consentExpired: { title: "This request has expired", body: "Start connecting again from the app." },
  consent: {
    title: "Connect an app",
    heading: (client) => `Let ${client} use your refood?`,
    identifiedBy: "Identified by:",
    registered: "a registration it made itself",
    returnsTo: "You will return to:",
    allow: "Allow",
    deny: "Cancel",
    scopes: {
      "recipes:read": "Read Recipes",
      "recipes:write": "Add and edit Recipes",
      "plan:read": "Read weekly plans and shopping lists",
      "plan:write": "Change weekly plans and shopping lists",
      "household:read": "See your Household",
      "kitchen-notes:write": "Write kitchen notes",
      import: "Import Recipes",
      "silpo:cart": "Change the Silpo cart",
      "refood:destructive": "Delete and clear things without asking in refood"
    }
  },
  legalLinks: {
    privacy: "Privacy",
    terms: "Terms"
  }
}

const uk: Messages = {
  inviteConfirm: (household, inviter) => ({
    title: `Приєднатися до «${household}»?`,
    body: `${inviter} запрошує вас до домогосподарства «${household}» у refood. Його учасники мають спільні рецепти, тижневі плани, кухонні нотатки та список покупок.`
  }),
  join: "Приєднатися",
  notNow: "Не зараз",
  inviteNotFound: {
    title: "Це посилання-запрошення не працює",
    body: "Перевірте, чи ви відкрили посилання повністю, або попросіть нове запрошення."
  },
  inviteRefused: {
    Used: { title: "Цим запрошенням уже скористалися", body: "Кожне запрошення діє один раз. Попросіть нове." },
    Expired: { title: "Термін дії запрошення минув", body: "Попросіть нове." },
    Revoked: { title: "Запрошення скасовано", body: "Той, хто його надіслав, скасував його. Попросіть нове." }
  },
  alreadyInHousehold: {
    title: "Ви вже належите до домогосподарства",
    body: "Щоб приєднатися до іншого, спершу вийдіть із поточного в профілі."
  },
  telegramConfirm: (account) => ({
    title: `Підключити Telegram ${account}?`,
    body: `Обліковий запис Telegram ${account} зможе діяти від вашого імені в refood: читати й змінювати рецепти, тижневі плани, кухонні нотатки та список покупок вашого домогосподарства і спілкуватися з помічником замість вас. Підключайте, лише якщо це ваш обліковий запис і ви самі попросили в бота це посилання.`
  }),
  telegramLink: "Підключити цей обліковий запис",
  telegramLinked: (account) => ({
    title: "Telegram підключено",
    body: `${account} тепер підключено до вас. Щоб скасувати, надішліть боту /unlink.`
  }),
  telegramNotFound: {
    title: "Це посилання не працює",
    body: "Надішліть боту refood /link, щоб отримати нове."
  },
  telegramRefused: {
    Used: { title: "Цим посиланням уже скористалися", body: "Кожне посилання діє один раз. Надішліть боту /link." },
    Expired: { title: "Термін дії посилання минув", body: "Надішліть боту /link, щоб отримати нове." },
    Revoked: { title: "Посилання скасовано", body: "Надішліть боту /link, щоб отримати нове." }
  },
  telegramAlreadyLinked: {
    title: "Цей обліковий запис Telegram уже підключено",
    body: "Спершу надішліть боту /unlink із того облікового запису."
  },
  signInFailed: { title: "Не вдалося ввійти", body: "Спробуйте ще раз." },
  signInUnavailable: {
    title: "Вхід зараз недоступний",
    body: "Сервіс входу не відповів. Спробуйте ще раз за кілька хвилин."
  },
  tryAgain: "Спробувати ще раз",
  openRefood: "Відкрити refood",
  clientRefused: {
    title: "Цей застосунок не може під’єднатися",
    body: "Не вдалося перевірити, хто він і куди повертає. Йому нічого не передано."
  },
  consentExpired: { title: "Термін запиту минув", body: "Почніть під’єднання в застосунку знову." },
  consent: {
    title: "Під’єднати застосунок",
    heading: (client) => `Дозволити ${client} користуватися вашим refood?`,
    identifiedBy: "Ідентифікується як:",
    registered: "реєстрація, яку він створив сам",
    returnsTo: "Ви повернетеся до:",
    allow: "Дозволити",
    deny: "Скасувати",
    scopes: {
      "recipes:read": "Читати рецепти",
      "recipes:write": "Додавати й змінювати рецепти",
      "plan:read": "Читати тижневі плани та списки покупок",
      "plan:write": "Змінювати тижневі плани та списки покупок",
      "household:read": "Бачити ваше домогосподарство",
      "kitchen-notes:write": "Писати кухонні нотатки",
      import: "Імпортувати рецепти",
      "silpo:cart": "Змінювати кошик Сільпо",
      "refood:destructive": "Видаляти й очищати без запиту в refood"
    }
  },
  legalLinks: {
    privacy: "Конфіденційність",
    terms: "Умови"
  }
}

export const messages: Readonly<Record<Locale, Messages>> = { en, uk }
