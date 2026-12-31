import { Option, Schema } from "effect"
import { maxUrlLength } from "./Url.ts"

/** A public video the pipeline can import. Only its id is kept, so nothing else of the URL reaches a tool. */
export const VideoSource = Schema.TaggedUnion({
  YouTube: { videoId: Schema.String },
  Instagram: { kind: Schema.Literals(["p", "reel"]), code: Schema.String }
})
export type VideoSource = typeof VideoSource.Type

/** The one URL form that is handed to `yt-dlp` and stored with the draft. */
export const canonicalUrl = (source: VideoSource): string =>
  source._tag === "YouTube"
    ? `https://www.youtube.com/watch?v=${source.videoId}`
    : `https://www.instagram.com/${source.kind}/${source.code}/`

const youtubeId = /^[A-Za-z0-9_-]{6,20}$/u
const instagramCode = /^[A-Za-z0-9_-]{5,64}$/u

const youtubeHosts: ReadonlySet<string> = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com"
])
const instagramHosts: ReadonlySet<string> = new Set(["instagram.com", "www.instagram.com"])

const youtube = (id: string | null | undefined): Option.Option<VideoSource> =>
  id !== null && id !== undefined && youtubeId.test(id)
    ? Option.some(VideoSource.cases.YouTube.make({ videoId: id }))
    : Option.none()

const instagram = (segments: readonly string[]): Option.Option<VideoSource> => {
  const [first, code, ...rest] = segments
  if (rest.length > 0 || code === undefined || !instagramCode.test(code)) {
    return Option.none()
  }
  if (first === "p") {
    return Option.some(VideoSource.cases.Instagram.make({ kind: "p", code }))
  }
  return first === "reel" || first === "reels"
    ? Option.some(VideoSource.cases.Instagram.make({ kind: "reel", code }))
    : Option.none()
}

/**
 * Reads one URL as a YouTube video or Short, or an Instagram post or Reel. Everything else is
 * refused, `/live/`, `/embed/`, `/share/` and `/<user>/reel/` included.
 */
export const parseVideoUrl = (input: string): Option.Option<VideoSource> => {
  const text = input.trim()
  // The WHATWG parser silently drops tabs and newlines inside a URL, so refuse them first.
  const url = text.length > maxUrlLength || /\s/u.test(text) ? null : URL.parse(text)
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) {
    return Option.none()
  }
  if (url.username !== "" || url.password !== "" || url.port !== "") {
    return Option.none()
  }
  const host = url.hostname.replace(/\.$/u, "")
  const segments = url.pathname.replace(/^\/|\/$/gu, "").split("/")
  if (host === "youtu.be") {
    return segments.length === 1 ? youtube(segments[0]) : Option.none()
  }
  if (youtubeHosts.has(host)) {
    if (url.pathname === "/watch") {
      return youtube(url.searchParams.get("v"))
    }
    return segments.length === 2 && segments[0] === "shorts" ? youtube(segments[1]) : Option.none()
  }
  return instagramHosts.has(host) ? instagram(segments) : Option.none()
}

/** The first importable video a message mentions, anywhere in its prose. */
export const findVideoSource = (text: string): Option.Option<VideoSource> => {
  for (const candidate of text.match(/https?:\/\/[^\s<>]+/giu) ?? []) {
    const source = parseVideoUrl(candidate.replace(/[.,;:!?)\]}"'»”’…*]+$/u, ""))
    if (Option.isSome(source)) {
      return source
    }
  }
  return Option.none()
}
