import { aiLimitText, type ModelFailure, modelCauses } from "./AgentEvent.ts"
import type { Locale } from "./Locale.ts"
import type { ImportFailure } from "./Records.ts"
import { outageText, ServiceCause, type ServiceName } from "./Outage.ts"

// The import failures that are not about what the Member sent: a website, the model or refood itself.

interface Outage {
  readonly service: ServiceName
  readonly cause: ServiceCause
}

const silent = ServiceCause.cases.Silent.make({})
const broken = ServiceCause.cases.Broken.make({})
const busy = ServiceCause.cases.Busy.make({})
const blocked = ServiceCause.cases.Blocked.make({})
const model = (failure: ModelFailure): Outage => ({ service: "model", cause: modelCauses[failure] })

/** The service and cause of each failure an outside service causes. */
export const importOutages = {
  siteSilent: { service: "recipeSite", cause: silent },
  siteBroken: { service: "recipeSite", cause: broken },
  siteBusy: { service: "recipeSite", cause: busy },
  siteBlocked: { service: "recipeSite", cause: blocked },
  videoSiteSilent: { service: "videoSite", cause: silent },
  videoSiteBroken: { service: "videoSite", cause: broken },
  videoSiteBusy: { service: "videoSite", cause: busy },
  videoSiteBlocked: { service: "videoSite", cause: blocked },
  videoSiteUnclear: { service: "videoSite", cause: ServiceCause.cases.Unclear.make({}) },
  modelSilent: model("modelSilent"),
  modelBroken: model("modelBroken"),
  modelBusy: model("modelBusy"),
  modelRefused: model("modelRefused")
} as const satisfies Partial<Readonly<Record<ImportFailure, Outage>>>

export type ImportOutage = keyof typeof importOutages

const isImportOutage = (failure: ImportFailure): failure is ImportOutage => Object.hasOwn(importOutages, failure)

/** The service and cause behind a failure, when an outside service is behind it. */
export const importOutageOf = (failure: ImportFailure): Outage | undefined =>
  isImportOutage(failure) ? importOutages[failure] : undefined

const internalTexts: Readonly<Record<Locale, string>> = {
  en: "Something went wrong inside refood. This is our fault, not yours. Try again in a minute.",
  uk: "Щось пішло не так у самому refood. Це наша помилка, ви тут ні до чого. Спробуйте ще раз за хвилину."
}

/** What a Member reads for each, the same in every client. */
export const importOutageTexts = (
  locale: Locale
): Readonly<Record<ImportOutage | "quotaExhausted" | "internal", string>> => {
  const text = (failure: ImportOutage) => {
    const { cause, service } = importOutages[failure]
    return outageText(service, cause, locale)
  }
  return {
    siteSilent: text("siteSilent"),
    siteBroken: text("siteBroken"),
    siteBusy: text("siteBusy"),
    siteBlocked: text("siteBlocked"),
    videoSiteSilent: text("videoSiteSilent"),
    videoSiteBroken: text("videoSiteBroken"),
    videoSiteBusy: text("videoSiteBusy"),
    videoSiteBlocked: text("videoSiteBlocked"),
    videoSiteUnclear: text("videoSiteUnclear"),
    modelSilent: text("modelSilent"),
    modelBroken: text("modelBroken"),
    modelBusy: text("modelBusy"),
    modelRefused: text("modelRefused"),
    quotaExhausted: aiLimitText(locale),
    internal: internalTexts[locale]
  }
}
