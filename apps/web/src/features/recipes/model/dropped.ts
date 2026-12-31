import { Option } from "effect"
import { isVideoLink } from "./importing.ts"

/** What a Member dropped or pasted onto the add form, as far as an import can start from it. */
export type Dropped =
  | { readonly _tag: "Photo"; readonly file: File }
  | { readonly _tag: "Link"; readonly mode: "link" | "video"; readonly link: string }

const photoTypes = ["image/jpeg", "image/png", "image/webp"]

/** The first photo among the files, else the first line of the text when it is an https link. */
export const dropped = (files: readonly File[], text: string): Option.Option<Dropped> => {
  const photo = files.find((file) => photoTypes.includes(file.type))
  if (photo !== undefined) return Option.some({ _tag: "Photo", file: photo })
  // A dragged link list may start with `#` comment lines.
  const line = text
    .split("\n")
    .map((part) => part.trim())
    .find((part) => part !== "" && !part.startsWith("#"))
  const url = line === undefined ? null : URL.parse(line)
  if (url?.protocol !== "https:") return Option.none()
  return Option.some({ _tag: "Link", mode: isVideoLink(url) ? "video" : "link", link: url.href })
}
