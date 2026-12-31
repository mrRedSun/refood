import type { Locale, TokenRefusal } from "@refood/domain"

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
  readonly signInFailed: PageText
  readonly signInUnavailable: PageText
  readonly tryAgain: string
  readonly openRefood: string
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
  signInFailed: { title: "Signing in did not work", body: "Please try again." },
  signInUnavailable: {
    title: "Signing in is unavailable right now",
    body: "The sign-in service did not answer. Please try again in a few minutes."
  },
  tryAgain: "Try again",
  openRefood: "Open refood"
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
  signInFailed: { title: "Не вдалося ввійти", body: "Спробуйте ще раз." },
  signInUnavailable: {
    title: "Вхід зараз недоступний",
    body: "Сервіс входу не відповів. Спробуйте ще раз за кілька хвилин."
  },
  tryAgain: "Спробувати ще раз",
  openRefood: "Відкрити refood"
}

export const messages: Readonly<Record<Locale, Messages>> = { en, uk }
