import { Schema } from "effect"
import type { Locale } from "./Locale.ts"

// Why a call to an outside service failed, and what a Member reads about it. Each service maps its
// own errors to a `ServiceCause` once, at its edge; every client words it with `outageText`.

/** The version refood names itself with, in `User-Agent` and to an MCP server. */
export const clientVersion = "1.0.0"

/** Sent on outside requests: a library's default name gets refused (Silpo's Cloudflare, #169). */
export const userAgent = `refood/${clientVersion}`

export const ServiceName = Schema.Literals(["silpo", "model", "telegram", "signIn"])
export type ServiceName = typeof ServiceName.Type

export const ServiceCause = Schema.TaggedUnion({
  /** No answer: the network failed or the time ran out. */
  Silent: {},
  /** The service answered with a fault of its own (5xx). */
  Broken: {},
  /** The service asks to slow down, and for how long when it says. */
  Busy: { retryAfterSeconds: Schema.optionalKey(Schema.Int) },
  /** refood's side: the service refused refood, or answered something refood cannot read. */
  Refused: {},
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
  return status >= 500 ? ServiceCause.cases.Broken.make({}) : ServiceCause.cases.Refused.make({})
}

/** The log fields of one failed outside request. Never an address, a token or a body. */
export const outageAnnotations = (service: ServiceName, cause: ServiceCause, status?: number) => ({
  service,
  cause: cause._tag,
  ...(status === undefined ? {} : { status })
})

interface EnglishName {
  readonly name: string
  readonly many: boolean
  /** What is not at fault when refood is. */
  readonly blameless: string
}

const english: Readonly<Record<ServiceName, EnglishName>> = {
  silpo: { name: "Silpo", many: false, blameless: "your account" },
  model: { name: "the chef's AI service", many: false, blameless: "anything you did" },
  telegram: { name: "Telegram", many: false, blameless: "your account" },
  signIn: { name: "the sign-in service", many: false, blameless: "your account" }
}

interface UkrainianName {
  readonly nominative: string
  readonly genitive: string
  readonly instrumental: string
  readonly blameless: string
}

const ukrainian: Readonly<Record<ServiceName, UkrainianName>> = {
  silpo: { nominative: "Сільпо", genitive: "Сільпо", instrumental: "Сільпо", blameless: "вашого облікового запису" },
  model: {
    nominative: "ШІ-сервіс шефа",
    genitive: "ШІ-сервісу шефа",
    instrumental: "ШІ-сервісом шефа",
    blameless: "ваших дій"
  },
  telegram: {
    nominative: "Telegram",
    genitive: "Telegram",
    instrumental: "Telegram",
    blameless: "вашого облікового запису"
  },
  signIn: {
    nominative: "сервіс входу",
    genitive: "сервісу входу",
    instrumental: "сервісом входу",
    blameless: "вашого облікового запису"
  }
}

const capitalized = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const minutes = (seconds: number): string => String(Math.max(1, Math.ceil(seconds / 60)))

const englishText = (service: ServiceName, cause: ServiceCause): string => {
  const { blameless, many, name } = english[service]
  const subject = capitalized(name)
  switch (cause._tag) {
    case "Silent":
      return `${subject} ${many ? "aren't" : "isn't"} answering right now. Try again in a few minutes.`
    case "Broken":
      return `${subject} ${many ? "are" : "is"} having trouble right now. It's on their side. Try again in a few minutes.`
    case "Busy": {
      const wait = cause.retryAfterSeconds === undefined ? "a few minutes" : `${minutes(cause.retryAfterSeconds)} min`
      return `${subject} ${many ? "are" : "is"} too busy right now. Try again in ${wait}.`
    }
    case "Refused":
      return `refood couldn't work with ${name}. This is a fault in refood, not in ${name} or ${blameless}. Trying again won't help for now.`
    case "Internal":
      return `Something went wrong inside refood. This is our fault, not ${name}'s. Try again in a minute.`
    case "NeedsMember":
      return `${subject} needs you to connect again. You can do that in Profile.`
  }
}

const ukrainianText = (service: ServiceName, cause: ServiceCause): string => {
  const { blameless, genitive, instrumental, nominative } = ukrainian[service]
  switch (cause._tag) {
    case "Silent":
      return `${capitalized(nominative)} зараз не відповідає. Спробуйте ще раз за кілька хвилин.`
    case "Broken":
      return `У ${genitive} зараз збій на їхньому боці. Спробуйте ще раз за кілька хвилин.`
    case "Busy": {
      const wait = cause.retryAfterSeconds === undefined ? "кілька хвилин" : `${minutes(cause.retryAfterSeconds)} хв`
      return `У ${genitive} зараз забагато запитів. Спробуйте ще раз за ${wait}.`
    }
    case "Refused":
      return `refood не вдалося попрацювати з ${instrumental}. Це помилка refood, а не ${genitive} чи ${blameless}. Повторні спроби поки не допоможуть.`
    case "Internal":
      return `Щось пішло не так у самому refood. Це наша помилка, а не ${genitive}. Спробуйте ще раз за хвилину.`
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
