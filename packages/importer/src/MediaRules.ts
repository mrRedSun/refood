// The pure half of the media tools: the exact argument arrays, and the reading of what they print.
import { Option, Schema } from "effect"

/** Flags every `yt-dlp` call carries: anonymous, no user configuration, two extractors only. */
const ytDlpBase: readonly string[] = [
  "--ignore-config",
  "--no-cache-dir",
  "--no-cookies",
  "--no-cookies-from-browser",
  "--no-warnings",
  "--no-playlist",
  "--no-progress",
  "--use-extractors",
  "youtube,instagram",
  "--js-runtimes",
  "deno",
  "--socket-timeout",
  "20"
]

export const ytDlpArgs = {
  metadata: (url: string): readonly string[] => [
    ...ytDlpBase,
    "--playlist-end",
    "2",
    "--retries",
    "2",
    "--extractor-retries",
    "1",
    "--dump-single-json",
    "--skip-download",
    "--",
    url
  ],
  /** `res` is the shorter side, so a portrait Reel counts as 720p at 720×1280. */
  download: (snapshot: string, output: string, maxBytes: number): readonly string[] => [
    ...ytDlpBase,
    "--retries",
    "2",
    "--max-filesize",
    String(maxBytes),
    "--match-filters",
    "!is_live",
    "-f",
    "bestvideo[ext=mp4]/bestvideo/best",
    "-S",
    "res:720",
    "-o",
    output,
    "--load-info-json",
    snapshot
  ],
  captions: (snapshot: string, output: string): readonly string[] => [
    ...ytDlpBase,
    "--retries",
    "1",
    "--skip-download",
    "--write-subs",
    "--write-auto-subs",
    "--sub-langs",
    "en,uk,ru,en-orig,uk-orig,ru-orig",
    "--sub-format",
    "vtt",
    "-o",
    output,
    "--load-info-json",
    snapshot
  ],
  comments: (url: string, output: string): readonly string[] => [
    ...ytDlpBase,
    "--retries",
    "1",
    "--skip-download",
    "--write-info-json",
    "--write-comments",
    "--extractor-args",
    "youtube:comment_sort=top;max_comments=50,40,10,2,2",
    "-o",
    output,
    "--",
    url
  ]
}

/** The demuxers a download may be read with. Forcing one keeps a playlist from being followed. */
export type Demuxer = "mov" | "matroska"

export const demuxerFor = (fileName: string): Option.Option<Demuxer> => {
  if (/\.(?:mp4|m4v|mov)$/u.test(fileName)) {
    return Option.some("mov")
  }
  return /\.(?:webm|mkv)$/u.test(fileName) ? Option.some("matroska") : Option.none()
}

export const ffprobeArgs = (demuxer: Demuxer, input: string): readonly string[] => [
  "-v",
  "error",
  "-protocol_whitelist",
  "file,pipe",
  "-f",
  demuxer,
  "-show_entries",
  "format=duration",
  "-of",
  "json",
  "-i",
  input
]

export const maxFrames = 12

/** Seconds between sampled frames: the whole video in at most `maxFrames`, never closer than 2 s. */
export const frameInterval = (durationSeconds: number): number => Math.max(2, durationSeconds / maxFrames)

/** The long edge is limited to 768 px, and a smaller video is not enlarged. */
export const ffmpegArgs = (
  demuxer: Demuxer,
  input: string,
  output: string,
  intervalSeconds: number
): readonly string[] => [
  "-hide_banner",
  "-loglevel",
  "error",
  "-nostdin",
  "-protocol_whitelist",
  "file,pipe",
  "-f",
  demuxer,
  "-i",
  input,
  "-map",
  "0:v:0",
  "-vf",
  `fps=1/${intervalSeconds.toFixed(3)},scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2`,
  "-frames:v",
  String(maxFrames),
  "-q:v",
  "5",
  output
]

export type ToolFailureReason =
  | "rateLimited"
  | "serverError"
  | "forbidden"
  | "loginRequired"
  | "unavailable"
  | "networkTimeout"
  | "commandMissing"
  | "outputLimit"
  | "timedOut"
  | "failed"

/** Turns a tool's stderr into a reason that can be logged. The text itself never is. */
export const classifyStderr = (stderr: string): ToolFailureReason => {
  const text = stderr.toLowerCase()
  const rules: readonly (readonly [RegExp, ToolFailureReason])[] = [
    [/http error 429|rate.?limit|too many requests/u, "rateLimited"],
    // Before "unavailable", which a 503 says too.
    [/http error 5\d\d/u, "serverError"],
    [/http error 403|\bforbidden\b/u, "forbidden"],
    [/\blog ?in\b|login required|authentication|\bcookies\b/u, "loginRequired"],
    [/http error 404|\bnot found\b|\bunavailable\b|private video/u, "unavailable"],
    [/timed out|\btimeout\b/u, "networkTimeout"]
  ]
  return rules.find(([pattern]) => pattern.test(text))?.[1] ?? "failed"
}

const JsonObject = Schema.Record(Schema.String, Schema.Unknown)
const asJsonObject = Schema.decodeUnknownOption(JsonObject)
const parseJsonObject = Schema.decodeUnknownOption(Schema.fromJsonString(JsonObject))

export type Selection =
  | { readonly _tag: "Single"; readonly info: Readonly<Record<string, unknown>> }
  | { readonly _tag: "Multiple" }
  | { readonly _tag: "Invalid" }

/**
 * Flattens the metadata of one video. Instagram wraps a single Reel in a playlist, and keeps the
 * post's caption on that wrapper, so the entry inherits the text it lacks. A playlist with any
 * other number of entries is not one video.
 */
const flatten = (document: Readonly<Record<string, unknown>>, depth: number): Selection => {
  if (document["_type"] !== "playlist" && document["entries"] === undefined) {
    return { _tag: "Single", info: document }
  }
  const entries = document["entries"]
  if (!Array.isArray(entries) || entries.length !== 1 || depth > 2) {
    return { _tag: "Multiple" }
  }
  const entry = asJsonObject(entries[0])
  if (Option.isNone(entry)) {
    return { _tag: "Multiple" }
  }
  const inherited = Object.fromEntries(
    ["title", "description"].flatMap((key) => {
      const own = entry.value[key]
      return (own === undefined || own === null || own === "") && typeof document[key] === "string"
        ? [[key, document[key]]]
        : []
    })
  )
  return flatten({ ...entry.value, ...inherited }, depth + 1)
}

export const selectSingleVideo = (json: string): Selection => {
  const document = parseJsonObject(json)
  return Option.isNone(document) ? { _tag: "Invalid" } : flatten(document.value, 0)
}

const OptionalString = Schema.optionalKey(Schema.NullOr(Schema.String))

/** The metadata fields the pipeline reads. The rest is handed back to `yt-dlp` untouched. */
export const VideoMetadata = Schema.Struct({
  title: OptionalString,
  description: OptionalString,
  duration: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  is_live: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  live_status: OptionalString,
  /** Uploaded subtitles by language. A language missing here has only automatic captions. */
  subtitles: Schema.optionalKey(Schema.NullOr(JsonObject))
})
export type VideoMetadata = typeof VideoMetadata.Type

export const isLive = (metadata: VideoMetadata): boolean =>
  metadata.is_live === true || metadata.live_status === "is_live" || metadata.live_status === "is_upcoming"

/** A second of slack, since platforms round durations. */
export const isTooLong = (durationSeconds: number, maxSeconds: number): boolean => durationSeconds > maxSeconds + 1

const Probe = Schema.fromJsonString(Schema.Struct({ format: Schema.Struct({ duration: Schema.NumberFromString }) }))
const decodeProbe = Schema.decodeUnknownOption(Probe)

/** The measured duration, when it is a finite positive number. */
export const probeDuration = (json: string): Option.Option<number> =>
  decodeProbe(json).pipe(
    Option.map((probe) => probe.format.duration),
    Option.filter((duration) => Number.isFinite(duration) && duration > 0)
  )
