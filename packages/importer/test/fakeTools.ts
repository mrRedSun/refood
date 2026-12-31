/** Stand-ins for `yt-dlp`, `ffmpeg` and `ffprobe`: real executables that replay a scripted video. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect, Option } from "effect"
import { defaultVideoSettings, type VideoSettings } from "../src/VideoSettings.ts"

export interface Scenario {
  readonly metadata?: unknown
  /** The downloaded file; none makes the download write nothing, as `--max-filesize` does. */
  readonly media?: Uint8Array | "none" | "hang"
  readonly vtt?: string
  readonly comments?: unknown
  readonly duration?: string
  /** What every `yt-dlp` metadata call prints to stderr before failing. */
  readonly stderr?: string
}

export const reelMetadata = {
  _type: "playlist",
  description: "Secret-caption: 200 г борошна та 2 eggs",
  entries: [{ id: "Abc123", title: "Secret-title pancakes", duration: 24, formats: [] }]
}

const script = (path: string, body: string) => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`)
  chmodSync(path, 0o700)
}

/** A scripted toolbox in its own temporary directory, removed with the scope. */
export const fakeTools = (scenario: Scenario) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = mkdtempSync(join(tmpdir(), "refood-fake-tools-"))
      const jobs = join(root, "jobs")
      mkdirSync(jobs)
      const at = (name: string) => join(root, name)
      writeFileSync(at("metadata.json"), JSON.stringify(scenario.metadata ?? reelMetadata))
      writeFileSync(at("probe.json"), JSON.stringify({ format: { duration: scenario.duration ?? "24.0" } }))
      if (scenario.media instanceof Uint8Array) {
        writeFileSync(at("media"), scenario.media)
      } else if (scenario.media === undefined) {
        writeFileSync(at("media"), "video")
      }
      if (scenario.vtt !== undefined) {
        writeFileSync(at("subs.vtt"), scenario.vtt)
      }
      if (scenario.comments !== undefined) {
        writeFileSync(at("comments.json"), JSON.stringify(scenario.comments))
      }
      if (scenario.stderr !== undefined) {
        writeFileSync(at("stderr"), scenario.stderr)
      }
      script(
        at("yt-dlp"),
        [
          `echo "$*" >> '${at("calls")}'`,
          `env >> '${at("env")}'`,
          `case "$*" in`,
          `*--dump-single-json*)`,
          `  if [ -f '${at("stderr")}' ]; then cat '${at("stderr")}' >&2; exit 1; fi`,
          `  cat '${at("metadata.json")}' ;;`,
          `*--write-comments*) cp '${at("comments.json")}' comments.info.json ;;`,
          `*--write-subs*) cp '${at("subs.vtt")}' source.uk.vtt ;;`,
          scenario.media === "hang"
            ? `*) sleep 60 & echo $! > '${at("pid")}'; wait ;;`
            : `*) if [ -f '${at("media")}' ]; then cp '${at("media")}' source.mp4; fi ;;`,
          `esac`
        ].join("\n")
      )
      script(at("ffprobe"), `cat '${at("probe.json")}'`)
      script(at("ffmpeg"), `printf one > frame-001.jpg; printf two > frame-002.jpg`)
      const settings: VideoSettings = {
        ...defaultVideoSettings,
        tmpDirectory: Option.some(jobs),
        ytDlp: at("yt-dlp"),
        ffmpeg: at("ffmpeg"),
        ffprobe: at("ffprobe")
      }
      const read = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : "")
      return { root, settings, read, at, leftovers: () => readdirSync(jobs) }
    }),
    ({ root }) =>
      Effect.sync(() => {
        rmSync(root, { recursive: true, force: true })
      })
  )
