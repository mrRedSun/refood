import { Schema } from "effect"
import type { Locale } from "./Locale.ts"

// Why a call to an outside service failed, and what a Member reads about it. Each service maps its
// own errors to a `ServiceCause` once, at its edge; every client words it with `outageText`.

/** The version refood names itself with, in `User-Agent` and to an MCP server. */
export const clientVersion = "1.0.0"

/** Sent on outside requests: a library's default name gets refused (Silpo's Cloudflare, #169). */
export const userAgent = `refood/${clientVersion}`

export const ServiceName = Schema.Literals([
  "silpo",
  "model",
  "telegram",
  "signIn",
  "recipeSite",
  "videoSite",
  "photos"
])
export type ServiceName = typeof ServiceName.Type

export const ServiceCause = Schema.TaggedUnion({
  /** No answer: the network failed or the time ran out. */
  Silent: {},
  /** The service answered with a fault of its own (5xx). */
  Broken: {},
  /** The service answered and did not do it, and whose side that is on cannot be told. */
  Unclear: {},
  /** The service asks to slow down, and for how long when it says. */
  Busy: { retryAfterSeconds: Schema.optionalKey(Schema.Int) },
  /** refood's side: the service refused refood, or answered something refood cannot read. */
  Refused: {},
  /** A website does not let refood read it: its own choice, not a fault of refood's. */
  Blocked: {},
  /** refood's own failure, such as its store. */
  Internal: {},
  /** Only the Member can fix it, by connecting again. */
  NeedsMember: {}
})
export type ServiceCause = typeof ServiceCause.Type

/** What an HTTP status that turned a request away says about whose side it is. */
export const causeOfStatus = (status: number, retryAfterSeconds?: number): ServiceCause => {
  if (status === 429) {
    return ServiceCause.cases.Busy.make(retryAfterSeconds === undefined ? {} : { retryAfterSeconds })
  }
  // 408 is a server that gave up waiting for the request: no answer to it.
  if (status === 408) {
    return ServiceCause.cases.Silent.make({})
  }
  return status >= 500 ? ServiceCause.cases.Broken.make({}) : ServiceCause.cases.Refused.make({})
}

/** The log fields for refood's AI allowance being used up, which is refood's to put right. */
export const quotaAnnotations = { service: "model", cause: "quotaExhausted" } as const

/**
 * The log fields of one failed outside request. Never an address, a token or a body. The api counts
 * refood's own failures by `service` and `cause`, so a failure is logged with both.
 */
export const outageAnnotations = (service: ServiceName, cause: ServiceCause, status?: number) => ({
  service,
  cause: cause._tag,
  ...(status === undefined ? {} : { status })
})

interface EnglishName {
  readonly name: string
  /** What is not at fault when refood is. */
  readonly blameless: string
  /** What follows "doesn't let refood read": the thing, and what the Member can do instead. */
  readonly blocked: string
}

const instead = " Instead, paste the recipe's text or add a photo of it."
const ukrainianInstead = " Натомість вставте текст рецепта або додайте його фото."

const english: Readonly<Record<ServiceName, EnglishName>> = {
  silpo: { name: "Silpo", blameless: "your account", blocked: "this." },
  model: { name: "the chef's AI service", blameless: "anything you did", blocked: "this." },
  telegram: { name: "Telegram", blameless: "your account", blocked: "this." },
  signIn: { name: "the sign-in service", blameless: "your account", blocked: "this." },
  recipeSite: { name: "the recipe site", blameless: "your link", blocked: `this page.${instead}` },
  videoSite: { name: "the video site", blameless: "your link", blocked: `this video.${instead}` },
  photos: { name: "the photo service", blameless: "anything you did", blocked: "this." }
}

interface UkrainianName {
  readonly nominative: string
  readonly genitive: string
  /** "With it there is ...": "у Сільпо", "на сайті". */
  readonly at: string
  /** What is not at fault when refood is, with its verb's subject: nominative. */
  readonly blameless: string
  readonly blocked: string
}

const ukrainian: Readonly<Record<ServiceName, UkrainianName>> = {
  silpo: { nominative: "Сільпо", genitive: "Сільпо", at: "у Сільпо", blameless: "ваш обліковий запис", blocked: "це." },
  model: {
    nominative: "ШІ-сервіс шефа",
    genitive: "ШІ-сервісу шефа",
    at: "у ШІ-сервісі шефа",
    blameless: "ваші дії",
    blocked: "це."
  },
  telegram: {
    nominative: "Telegram",
    genitive: "Telegram",
    at: "у Telegram",
    blameless: "ваш обліковий запис",
    blocked: "це."
  },
  signIn: {
    nominative: "сервіс входу",
    genitive: "сервісу входу",
    at: "у сервісі входу",
    blameless: "ваш обліковий запис",
    blocked: "це."
  },
  recipeSite: {
    nominative: "сайт рецепта",
    genitive: "сайту рецепта",
    at: "на сайті рецепта",
    blameless: "ваше посилання",
    blocked: `цю сторінку.${ukrainianInstead}`
  },
  videoSite: {
    nominative: "сайт із відео",
    genitive: "сайту з відео",
    at: "на сайті з відео",
    blameless: "ваше посилання",
    blocked: `це відео.${ukrainianInstead}`
  },
  photos: {
    nominative: "фотосервіс",
    genitive: "фотосервісу",
    at: "у фотосервісі",
    blameless: "ваші дії",
    blocked: "це."
  }
}

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const minutes = (seconds: number): string => String(Math.max(1, Math.ceil(seconds / 60)))

const englishText = (service: ServiceName, cause: ServiceCause): string => {
  const { blameless, blocked, name } = english[service]
  const subject = capitalized(name)
  switch (cause._tag) {
    case "Silent":
      return `${subject} isn't answering right now. Try again in a few minutes.`
    case "Broken":
      return `${subject} is having trouble right now. It's on their side. Try again in a few minutes.`
    case "Unclear":
      return `${subject} couldn't complete this request. Try again in a few minutes.`
    case "Busy": {
      const wait = cause.retryAfterSeconds === undefined ? "a few minutes" : `${minutes(cause.retryAfterSeconds)} min`
      return `${subject} is too busy right now. Try again in ${wait}.`
    }
    case "Refused":
      return `refood couldn't reach ${name} because of a fault on our side. ${subject} and ${blameless} are not the cause. Trying again won't help until we fix it.`
    case "Blocked":
      return `${subject} doesn't let refood read ${blocked}`
    case "Internal":
      return `Something went wrong inside refood. This is our fault, not ${name}'s. Try again in a minute.`
    case "NeedsMember":
      return `${subject} needs you to connect again. You can do that in Profile.`
  }
}

const ukrainianText = (service: ServiceName, cause: ServiceCause): string => {
  const { at, blameless, blocked, genitive, nominative } = ukrainian[service]
  switch (cause._tag) {
    case "Silent":
      return `${capitalized(nominative)} зараз не відповідає. Спробуйте ще раз за кілька хвилин.`
    case "Broken":
      return `${capitalized(at)} зараз технічний збій. Спробуйте ще раз за кілька хвилин.`
    case "Unclear":
      return `Не вдалося виконати запит ${at}. Спробуйте ще раз за кілька хвилин.`
    case "Busy": {
      const wait = cause.retryAfterSeconds === undefined ? "кілька хвилин" : `${minutes(cause.retryAfterSeconds)} хв`
      return `${capitalized(at)} зараз забагато запитів. Спробуйте ще раз за ${wait}.`
    }
    case "Refused":
      return `Не вдалося звернутися до ${genitive} через помилку в refood. ${capitalized(nominative)} і ${blameless} тут ні до чого. Поки ми її не виправимо, повторні спроби не допоможуть.`
    case "Blocked":
      return `${capitalized(nominative)} не дозволяє refood прочитати ${blocked}`
    case "Internal":
      return `Щось пішло не так у самому refood. Це наша помилка, ${nominative} тут ні до чого. Спробуйте ще раз за хвилину.`
    case "NeedsMember":
      return `Потрібно знову під’єднати ${nominative}. Це можна зробити в профілі.`
  }
}

/** What happened, whose side it is on, and what helps, in the Member's language. */
export const outageText = (service: ServiceName, cause: ServiceCause, locale: Locale): string => {
  switch (locale) {
    case "en":
      return englishText(service, cause)
    case "uk":
      return ukrainianText(service, cause)
  }
}
