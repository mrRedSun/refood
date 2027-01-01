import type { Locale } from "@refood/domain"
import { Effect, Layer, Option } from "effect"
import { HttpRouter, type HttpServerRequest, type HttpServerResponse } from "effect/http"
import { localeFromAcceptLanguage } from "../oidc/Flow.ts"
import { ApiSettings, type LegalSettings } from "../Settings.ts"
import { escapeHtml, htmlPage } from "./Html.ts"

interface LegalSection {
  readonly heading: string
  readonly paragraphs?: readonly string[]
  readonly items?: readonly string[]
}

interface LegalDocument {
  readonly title: string
  readonly intro: string
  readonly switchLabel: string
  readonly otherPageLabel: string
  readonly operatorLabel: string
  readonly contactLabel: string
  readonly contactFallback: string
  readonly sections: readonly LegalSection[]
}

/** Picks the language from `?lang=en|uk` first, falling back to `Accept-Language`, defaulting to `en`. */
export const resolveLegalLocale = (langParam: Option.Option<string>, acceptLanguage: Option.Option<string>): Locale => {
  if (Option.isSome(langParam)) {
    const value = langParam.value.trim().toLowerCase()
    if (value === "uk") {
      return "uk"
    }
    if (value === "en") {
      return "en"
    }
  }
  return localeFromAcceptLanguage(acceptLanguage)
}

const privacyCopy: Readonly<Record<Locale, LegalDocument>> = {
  en: {
    title: "Privacy Policy",
    intro:
      "refood is a self-hosted, private household application for meal planning, recipes, and grocery lists. It serves no ads, collects no analytics, and sets no third-party tracking cookies.",
    switchLabel: "Українська",
    otherPageLabel: "Terms of Use",
    operatorLabel: "Instance operator:",
    contactLabel: "Contact:",
    contactFallback: "Contact the operator of this refood instance with privacy or deletion requests.",
    sections: [
      {
        heading: "Data stored locally",
        paragraphs: ["All application data is stored in this instance's PostgreSQL database and local media storage:"],
        items: [
          "Account identity from Authelia OIDC sign-in: subject identifier, display name, and email address (when provided).",
          "A profile picture, if you set one. It is re-encoded on the server without its metadata and shown to your Household only.",
          "Optional private Member body metrics (age, sex, height, weight, and activity level), used only to compute local Mifflin-St Jeor daily energy targets. They are never logged, never shown to other Household members, and never sent to AI models.",
          "Household content: recipes, uploaded or imported photos, recipe revisions, weekly plans, shopping lists, chat threads, and KitchenNotes.",
          "Photos you add to a chat message. Each is re-encoded on the server without its metadata, such as where it was taken, and is shown to whoever can read that chat.",
          "Encrypted Сільпо OAuth tokens (AES-256-GCM) when a Member links their Сільпо account.",
          "Optional Telegram account link identifier when you connect the Telegram bot.",
          "OAuth and MCP client grants and hashed access or refresh tokens."
        ]
      },
      {
        heading: "Retention and your control",
        items: [
          "Soft-deleted items, closed agent checkpoints, and deleted chat content are automatically purged after 7 days.",
          "Deleting a chat removes its photos at once. A photo uploaded and never sent is removed after a day.",
          "Leaving a Household clears your private body metrics.",
          "You can disconnect Сільпо, unlink Telegram, and revoke MCP client access or personal tokens at any time."
        ]
      },
      {
        heading: "Cookies",
        paragraphs: [
          "refood uses strictly necessary cookies only: an HttpOnly, SameSite=Lax session cookie (and a short-lived sign-in cookie during OIDC login). No analytics, advertising, or third-party tracking cookies are used."
        ]
      },
      {
        heading: "External services",
        paragraphs: [
          "External services are contacted only when you sign in or explicitly invoke a feature that needs them:"
        ],
        items: [
          "Authelia OIDC for authentication.",
          "The configured AI model provider, which receives chat messages, the photos you add to them, recipe text or images, and calculated macro targets — never your raw private body measurements.",
          "Сільпо MCP for product search and shopping cart sync only. Checkout and payment never happen in refood.",
          "Telegram Bot API, only if you link your Telegram account.",
          "YouTube or Instagram, only when you submit a video link to import a recipe.",
          "Wikipedia, Wikimedia Commons, Openverse, TheMealDB, and Pixabay, only to find dish photos. They receive the dish name or your search words and nothing about your household; photo attribution is preserved."
        ]
      }
    ]
  },
  uk: {
    title: "Політика конфіденційності",
    intro:
      "refood — це приватний застосунок для планування харчування, рецептів і списків покупок, який розгортається на власному сервері. У ньому немає реклами, аналітики чи сторонніх cookie для відстеження.",
    switchLabel: "English",
    otherPageLabel: "Умови використання",
    operatorLabel: "Оператор екземпляра:",
    contactLabel: "Контакт:",
    contactFallback:
      "З питаннями щодо конфіденційності або видалення даних звертайтеся до оператора цього екземпляра refood.",
    sections: [
      {
        heading: "Які дані зберігаються локально",
        paragraphs: [
          "Усі дані зберігаються в базі даних PostgreSQL та локальному сховищі медіафайлів цього екземпляра:"
        ],
        items: [
          "Дані облікового запису зі входу через Authelia OIDC: ідентифікатор користувача, ім’я для відображення та електронна пошта (якщо передається).",
          "Фото профілю, якщо ви його додали. Сервер перекодовує його без метаданих і показує лише вашому домогосподарству.",
          "Необов’язкові приватні параметри тіла учасника (вік, стать, зріст, вага, рівень активності) — використовуються лише локально для розрахунку добової потреби в енергії за формулою Міффліна — Сан-Жеора. Вони ніколи не потрапляють у журнали, не показуються іншим учасникам домогосподарства і не передаються моделям ШІ.",
          "Дані домогосподарства: рецепти, завантажені чи імпортовані фото, історія змін рецептів, тижневі плани, списки покупок, чати та кухонні нотатки (KitchenNotes).",
          "Фото, які ви додаєте до повідомлення в чаті. Сервер перекодовує кожне без метаданих, зокрема без місця зйомки, і показує тим, хто може читати цей чат.",
          "Зашифровані OAuth-токени Сільпо (AES-256-GCM), якщо учасник під’єднав обліковий запис Сільпо.",
          "Необов’язковий ідентифікатор прив’язки Telegram, якщо ви під’єднали бота Telegram.",
          "Дозволи OAuth/MCP-клієнтів і хешовані токени доступу та оновлення."
        ]
      },
      {
        heading: "Зберігання даних і ваш контроль",
        items: [
          "М’яко видалені елементи, закриті контрольні точки агента та видалені повідомлення чатів автоматично остаточно видаляються через 7 днів.",
          "Видалення чату одразу видаляє його фото. Завантажене, але не надіслане фото видаляється за добу.",
          "Вихід із домогосподарства очищає ваші приватні параметри тіла.",
          "Ви можете в будь-який момент від’єднати Сільпо, відв’язати Telegram і відкликати доступ MCP-клієнтів або персональні токени."
        ]
      },
      {
        heading: "Файли cookie",
        paragraphs: [
          "refood використовує лише технічно необхідні cookie: сесійний cookie з прапорцями HttpOnly та SameSite=Lax (а також короткочасний cookie під час входу через OIDC). Аналітичні, рекламні або сторонні cookie для відстеження не використовуються."
        ]
      },
      {
        heading: "Зовнішні сервіси",
        paragraphs: [
          "Звернення до зовнішніх сервісів відбувається лише під час входу або коли ви самі запускаєте відповідну дію:"
        ],
        items: [
          "Authelia OIDC — для автентифікації.",
          "Налаштований провайдер моделі ШІ — отримує повідомлення чату, додані до них фото, текст або зображення рецептів і розраховані цілі за макронутрієнтами, але ніколи не отримує вихідні приватні параметри тіла.",
          "Сільпо MCP — лише для пошуку товарів і синхронізації кошика покупок. Оформлення замовлення та оплата ніколи не відбуваються в refood.",
          "Telegram Bot API — лише якщо ви прив’язали обліковий запис Telegram.",
          "YouTube або Instagram — лише коли ви самі передаєте посилання на відео для імпорту рецепта.",
          "Wikipedia, Wikimedia Commons, Openverse, TheMealDB та Pixabay — лише для пошуку фото страв. Вони отримують назву страви або ваш пошуковий запит і нічого про ваше домогосподарство; авторство фото зберігається."
        ]
      }
    ]
  }
}

const termsCopy: Readonly<Record<Locale, LegalDocument>> = {
  en: {
    title: "Terms of Use",
    intro:
      'refood is self-hosted, invite-only personal household software distributed under the MIT License and provided "as is", without warranty of any kind.',
    switchLabel: "Українська",
    otherPageLabel: "Privacy Policy",
    operatorLabel: "Instance operator:",
    contactLabel: "Contact:",
    contactFallback: "For access or operator questions, contact the operator of this refood instance.",
    sections: [
      {
        heading: "Nutrition, calorie, and allergen disclaimer",
        paragraphs: [
          "Mifflin-St Jeor daily energy targets and AI-assisted ingredient, calorie, or macronutrient estimates are informational approximations only. They are not medical, clinical, or dietary advice.",
          "Always verify allergens, dietary restrictions, and packaged product labels independently before preparing or consuming food."
        ]
      },
      {
        heading: "Grocery carts and third-party services",
        paragraphs: [
          "Items added through the Сільпо integration form a draft shopping cart only. Checkout, delivery, pricing, and payment happen solely on Сільпо under Сільпо's own terms and policies.",
          "refood is not affiliated with Сільпо or other third-party services you choose to connect."
        ]
      },
      {
        heading: "User-imported content",
        paragraphs: [
          "You are responsible for the links, recipes, text, and photos you import or upload, and for respecting third-party copyrights, licenses, and terms of service."
        ]
      },
      {
        heading: "Acceptable use and access",
        paragraphs: [
          "Access to this instance is private and by invitation. Use it only for personal household meal planning and shopping. The instance operator may modify, suspend, or revoke access at any time."
        ]
      }
    ]
  },
  uk: {
    title: "Умови використання",
    intro:
      "refood — це приватне програмне забезпечення для домогосподарства, яке розгортається на власному сервері з доступом за запрошенням, поширюється за ліцензією MIT і надається «як є» («as is»), без жодних гарантій.",
    switchLabel: "English",
    otherPageLabel: "Політика конфіденційності",
    operatorLabel: "Оператор екземпляра:",
    contactLabel: "Контакт:",
    contactFallback: "З питань доступу або роботи сервера звертайтеся до оператора цього екземпляра refood.",
    sections: [
      {
        heading: "Застереження щодо калорій, харчування та алергенів",
        paragraphs: [
          "Добові цілі за енергією за формулою Міффліна — Сан-Жеора та оцінки інгредієнтів, калорій чи макронутрієнтів за допомогою ШІ є лише орієнтовними інформаційними даними. Вони не є медичною чи дієтологічною порадою.",
          "Завжди самостійно перевіряйте алергени, дієтичні обмеження та склад на етикетках продуктів перед приготуванням або вживанням їжі."
        ]
      },
      {
        heading: "Кошики покупок і сторонні сервіси",
        paragraphs: [
          "Додавання товарів через інтеграцію із Сільпо формує лише чернетку кошика покупок. Оформлення замовлення, доставка, ціни та оплата відбуваються виключно в Сільпо за умовами та правилами Сільпо.",
          "refood не є афілійованим із Сільпо чи іншими сторонніми сервісами, які ви під’єднуєте."
        ]
      },
      {
        heading: "Контент, який імпортують користувачі",
        paragraphs: [
          "Ви несете відповідальність за посилання, рецепти, тексти та фотографії, які імпортуєте або завантажуєте, а також за дотримання авторських прав, ліцензій і правил сторонніх сервісів."
        ]
      },
      {
        heading: "Прийнятне використання та доступ",
        paragraphs: [
          "Доступ до цього екземпляра є приватним і надається за запрошенням. Використовуйте його лише для особистого планування харчування та покупок у домогосподарстві. Оператор екземпляра може змінити, призупинити або відкликати доступ у будь-який момент."
        ]
      }
    ]
  }
}

const renderSection = (section: LegalSection): string => {
  const paragraphs = (section.paragraphs ?? []).map((text) => `<p>${escapeHtml(text)}</p>`).join("\n")
  const items =
    section.items === undefined
      ? ""
      : `<ul>${section.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
  return `<section><h2>${escapeHtml(section.heading)}</h2>\n${paragraphs}${items === "" ? "" : `\n${items}`}</section>`
}

const renderOperator = (doc: LegalDocument, legal: LegalSettings): string => {
  const contact = Option.match(legal.contactEmail, {
    onNone: () => escapeHtml(doc.contactFallback),
    onSome: (email) => `${escapeHtml(doc.contactLabel)} <a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>`
  })
  return `<p class="meta"><strong>${escapeHtml(doc.operatorLabel)}</strong> ${escapeHtml(legal.operatorName)}<br>${contact}</p>`
}

const renderLegalPage = (
  path: "/privacy" | "/terms",
  otherPath: "/privacy" | "/terms",
  doc: LegalDocument,
  locale: Locale,
  legal: LegalSettings
): HttpServerResponse.HttpServerResponse => {
  const otherLocale: Locale = locale === "en" ? "uk" : "en"
  const body = `<nav class="topbar" aria-label="refood"><a class="brand" href="/">refood</a><a href="${path}?lang=${otherLocale}" hreflang="${otherLocale}">${escapeHtml(doc.switchLabel)}</a></nav>
<h1>${escapeHtml(doc.title)}</h1>
${renderOperator(doc, legal)}
<p>${escapeHtml(doc.intro)}</p>
${doc.sections.map(renderSection).join("\n")}
<footer class="page-footer"><a href="${otherPath}?lang=${locale}">${escapeHtml(doc.otherPageLabel)}</a><a href="${path}?lang=${otherLocale}" hreflang="${otherLocale}">${escapeHtml(doc.switchLabel)}</a></footer>`

  return htmlPage(locale, doc.title, body, { wide: true, footer: false })
}

const requestLocale = (request: HttpServerRequest.HttpServerRequest): Locale => {
  const lang = Option.fromNullishOr(new URL(request.url, "http://refood.invalid").searchParams.get("lang"))
  const acceptLanguage = Option.fromNullishOr(request.headers["accept-language"])
  return resolveLegalLocale(lang, acceptLanguage)
}

/** Public bilingual `/privacy` and `/terms` HTML pages, accessible without authentication. */
export const LegalRoutes = Layer.unwrap(
  Effect.gen(function* () {
    const { legal } = yield* ApiSettings

    const privacy = HttpRouter.add("GET", "/privacy", (request) => {
      const locale = requestLocale(request)
      return Effect.succeed(renderLegalPage("/privacy", "/terms", privacyCopy[locale], locale, legal))
    })

    const terms = HttpRouter.add("GET", "/terms", (request) => {
      const locale = requestLocale(request)
      return Effect.succeed(renderLegalPage("/terms", "/privacy", termsCopy[locale], locale, legal))
    })

    return Layer.mergeAll(privacy, terms)
  })
)
