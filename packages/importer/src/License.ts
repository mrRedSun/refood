/**
 * The license filter for found photos: CC0, public domain, CC BY and CC BY-SA pass. NC, ND,
 * fair use, other licenses and anything unreadable are refused. Pure.
 */
export type FoundLicense = "CC0" | "PD" | "CC-BY" | "CC-BY-SA"

// A CC BY code is `cc-by`, then `-sa`, then versions and a country port: `cc-by-sa-3.0-de`,
// `cc-by-sa-4.0,3.0`. A port only follows a version, so `cc-by-nc` and `cc-by-nd` do not match.
const attribution = /^cc-by(?<shareAlike>-sa)?(-[0-9]\.[0-9](,[0-9]\.[0-9])*(-(?!nc|nd)[a-z]{2,})?(-migrated)?)?$/u

/** A license code as Wikimedia Commons names it (`extmetadata.License`). */
export const commonsLicense = (code: string, nonFree: string | undefined): FoundLicense | undefined => {
  if (nonFree !== undefined && nonFree !== "" && nonFree !== "false") {
    return undefined
  }
  const normal = code.trim().toLowerCase()
  if (normal === "cc0" || normal === "cc-zero") {
    return "CC0"
  }
  if (normal === "pd" || normal.startsWith("pd-")) {
    return "PD"
  }
  const match = attribution.exec(normal)
  if (match === null) {
    return undefined
  }
  return match.groups?.["shareAlike"] === undefined ? "CC-BY" : "CC-BY-SA"
}

const openverse: Readonly<Record<string, FoundLicense>> = {
  cc0: "CC0",
  pdm: "PD",
  by: "CC-BY",
  "by-sa": "CC-BY-SA"
}

/** A license code as Openverse names it. */
export const openverseLicense = (code: string): FoundLicense | undefined =>
  Object.hasOwn(openverse, code) ? openverse[code] : undefined
