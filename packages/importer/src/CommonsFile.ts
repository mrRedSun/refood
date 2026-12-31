/**
 * Reading Wikimedia Commons addresses. Pure. English and Ukrainian Wikipedia host non-free,
 * fair-use files of their own, so only an address under Commons names a file to consider.
 */

const decodeName = (text: string): string | undefined => {
  try {
    return decodeURIComponent(text).replaceAll("_", " ")
  } catch {
    return undefined
  }
}

/** The file a Commons media or description page address names, or none for any other address. */
export const commonsFileName = (address: string): string | undefined => {
  const url = URL.parse(address)
  if (url?.protocol !== "https:") {
    return undefined
  }
  const parts = url.pathname.split("/").slice(1)
  if (url.hostname === "commons.wikimedia.org") {
    const [wiki, page = ""] = parts
    return wiki === "wiki" && page.startsWith("File:") ? decodeName(page.slice("File:".length)) : undefined
  }
  if (url.hostname !== "upload.wikimedia.org" && url.hostname !== "thumb.wikimedia.org") {
    return undefined
  }
  const [project, site, ...rest] = parts
  if (project !== "wikipedia" || site !== "commons") {
    return undefined
  }
  // Originals are `a/a7/Name.jpg`; thumbnails are `thumb/a/a7/Name.jpg/330px-Name.jpg`.
  const name = rest[0] === "thumb" ? rest[3] : rest[2]
  return name === undefined || name === "" ? undefined : decodeName(name)
}

/** A small rendition of a Commons thumbnail address, for a picker; any other address is unchanged. */
export const smallThumbnail = (address: string): string => address.replace(/\/[0-9]+px-(?=[^/]*$)/u, "/500px-")
