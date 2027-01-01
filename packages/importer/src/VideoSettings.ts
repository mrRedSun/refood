// Limits and executables of the video pipeline, read from Config with safe defaults.
import { Config, Data, type Duration, Effect, Option, Schema } from "effect"

export interface VideoSettings {
  readonly maxDurationSeconds: number
  readonly maxVideoBytes: number
  /** Videos processed at once. */
  readonly concurrency: number
  /**
   * The most that photos of imports that have not ended may take in the same tmpfs together. Photos
   * are written as soon as their job is started, also while it waits for a slot.
   */
  readonly photoSpaceBytes: number
  /** The tmpfs budget: `maxVideoBytes × concurrency + photoSpaceBytes` must fit in it. */
  readonly tmpfsBytes: number
  /** Where job directories are made: a tmpfs mount. None for the system's temporary directory. */
  readonly tmpDirectory: Option.Option<string>
  /** A video up to this size goes to the model itself; 0 always sends sampled frames. */
  readonly nativeVideoBytes: number
  readonly ytDlp: string
  readonly ffmpeg: string
  readonly ffprobe: string
  /** The PATH the tools get; `yt-dlp` needs `deno` on it. */
  readonly path: string
  readonly timeouts: {
    readonly metadata: Duration.Input
    readonly download: Duration.Input
    readonly captions: Duration.Input
    readonly comments: Duration.Input
    readonly probe: Duration.Input
    readonly frames: Duration.Input
    /** All of the above together. */
    readonly collect: Duration.Input
  }
}

export const defaultVideoSettings: VideoSettings = {
  maxDurationSeconds: 240,
  maxVideoBytes: 200_000_000,
  concurrency: 2,
  photoSpaceBytes: 100_000_000,
  tmpfsBytes: 512 * 1024 * 1024,
  tmpDirectory: Option.none(),
  nativeVideoBytes: 0,
  ytDlp: "yt-dlp",
  ffmpeg: "ffmpeg",
  ffprobe: "ffprobe",
  path: "/usr/local/bin:/usr/bin:/bin",
  timeouts: {
    metadata: "60 seconds",
    download: "4 minutes",
    captions: "60 seconds",
    comments: "45 seconds",
    probe: "30 seconds",
    frames: "2 minutes",
    collect: "6 minutes"
  }
}

const bounded = (name: string, minimum: number, maximum: number, fallback: number) =>
  Config.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })), name).pipe(Config.withDefault(fallback))

const text = (name: string, fallback: string) =>
  Config.schema(Schema.NonEmptyString, name).pipe(Config.withDefault(fallback))

export const videoConfig = Config.all({
  maxDurationSeconds: bounded("REFOOD_IMPORT_MAX_VIDEO_SECONDS", 15, 900, defaultVideoSettings.maxDurationSeconds),
  maxVideoBytes: bounded(
    "REFOOD_IMPORT_MAX_VIDEO_BYTES",
    10_000_000,
    1_000_000_000,
    defaultVideoSettings.maxVideoBytes
  ),
  concurrency: bounded("REFOOD_IMPORT_CONCURRENCY", 1, 16, defaultVideoSettings.concurrency),
  photoSpaceBytes: bounded(
    "REFOOD_IMPORT_PHOTO_SPACE_BYTES",
    10_000_000,
    64 * 1024 ** 3,
    defaultVideoSettings.photoSpaceBytes
  ),
  tmpfsBytes: bounded("REFOOD_IMPORT_TMPFS_BYTES", 10_000_000, 64 * 1024 ** 3, defaultVideoSettings.tmpfsBytes),
  tmpDirectory: Config.option(Config.schema(Schema.NonEmptyString, "REFOOD_IMPORT_TMP_DIR")),
  nativeVideoBytes: bounded("REFOOD_IMPORT_NATIVE_VIDEO_BYTES", 0, 100_000_000, defaultVideoSettings.nativeVideoBytes),
  ytDlp: text("REFOOD_YTDLP_PATH", defaultVideoSettings.ytDlp),
  ffmpeg: text("REFOOD_FFMPEG_PATH", defaultVideoSettings.ffmpeg),
  ffprobe: text("REFOOD_FFPROBE_PATH", defaultVideoSettings.ffprobe),
  path: text("PATH", defaultVideoSettings.path)
}).pipe(Config.map((read): VideoSettings => ({ ...read, timeouts: defaultVideoSettings.timeouts })))

export class VideoBudgetExceeded extends Data.TaggedError("VideoBudgetExceeded")<{
  readonly maxVideoBytes: number
  readonly concurrency: number
  readonly photoSpaceBytes: number
  readonly tmpfsBytes: number
}> {}

/** The largest videos of all concurrent jobs and the photos waiting to be read must fit together. */
export const checkBudget = (settings: VideoSettings): Effect.Effect<void, VideoBudgetExceeded> =>
  settings.maxVideoBytes * settings.concurrency + settings.photoSpaceBytes <= settings.tmpfsBytes
    ? Effect.void
    : Effect.fail(
        new VideoBudgetExceeded({
          maxVideoBytes: settings.maxVideoBytes,
          concurrency: settings.concurrency,
          photoSpaceBytes: settings.photoSpaceBytes,
          tmpfsBytes: settings.tmpfsBytes
        })
      )
