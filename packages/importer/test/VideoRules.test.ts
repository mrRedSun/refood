import { assert, describe, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  classifyStderr,
  demuxerFor,
  ffmpegArgs,
  ffprobeArgs,
  frameInterval,
  probeDuration,
  selectSingleVideo,
  ytDlpArgs
} from "../src/MediaRules.ts"
import { canonicalUrl, findVideoSource, parseVideoUrl } from "../src/VideoSource.ts"
import { authorComments, CommentsInfo, vttText } from "../src/VideoText.ts"

const canonical = (input: string) => Option.getOrUndefined(Option.map(parseVideoUrl(input), canonicalUrl))
const found = (input: string) => Option.getOrUndefined(Option.map(findVideoSource(input), canonicalUrl))

describe("video URLs", () => {
  it.each([
    ["https://youtube.com/shorts/abcDEF_1234?feature=share", "https://www.youtube.com/watch?v=abcDEF_1234"],
    ["https://youtu.be/abcDEF_1234?t=4", "https://www.youtube.com/watch?v=abcDEF_1234"],
    ["http://m.youtube.com/watch?v=abcDEF_1234&list=x", "https://www.youtube.com/watch?v=abcDEF_1234"],
    ["https://instagram.com/reels/Abc_123/?utm_source=test", "https://www.instagram.com/reel/Abc_123/"],
    ["https://www.instagram.com/p/Abc-123", "https://www.instagram.com/p/Abc-123/"],
    ["https://WWW.Instagram.com./reel/Abc12/", "https://www.instagram.com/reel/Abc12/"]
  ])("normalizes %s", (input, expected) => {
    assert.strictEqual(canonical(input), expected)
  })

  it.each([
    "https://youtu.be/",
    "https://youtube.com/playlist?list=abc",
    "https://www.youtube.com/live/abcDEF_1234",
    "https://www.youtube.com/embed/abcDEF_1234",
    "https://youtube.com.evil.test/shorts/abcDEF_1234",
    "https://instagram.com/share/reel/Abc123/",
    "https://instagram.com/share/Abc123",
    "https://instagram.com/someone/reel/Abc123/",
    "https://instagram.com/someone/",
    "https://instagram.example/p/Abc123/",
    "https://user:pass@instagram.com/p/Abc123/",
    "https://instagram.com:8443/p/Abc123/",
    "https://instagram.com/p/Abc\n123/",
    "file:///etc/passwd",
    "http://127.0.0.1/x"
  ])("refuses %s", (input) => {
    assert.isUndefined(canonical(input))
  })

  it.each([
    ["try this https://www.youtube.com/watch?v=abcDEF_1234!", "https://www.youtube.com/watch?v=abcDEF_1234"],
    ["(https://youtube.com/shorts/abcDEF_1234).", "https://www.youtube.com/watch?v=abcDEF_1234"],
    [
      "see https://example.com/x and https://instagram.com/reel/Abc123/ thanks",
      "https://www.instagram.com/reel/Abc123/"
    ],
    ["Дивись: https://youtu.be/abcDEF_1234», супер", "https://www.youtube.com/watch?v=abcDEF_1234"]
  ])("finds a video in prose: %s", (input, expected) => {
    assert.strictEqual(found(input), expected)
  })

  it("finds nothing in plain prose", () => {
    assert.isUndefined(found("борщ без посилань, https://example.com/recipe"))
  })
})

describe("playlist flattening", () => {
  it("flattens a one-entry playlist and keeps the post's caption", () => {
    const selection = selectSingleVideo(
      JSON.stringify({ _type: "playlist", description: "Add flour", entries: [{ id: "a", title: "Soup" }] })
    )
    assert.deepStrictEqual(selection, { _tag: "Single", info: { id: "a", title: "Soup", description: "Add flour" } })
  })

  it.each([
    ['{"_type":"playlist","entries":[]}', "Multiple"],
    ['{"_type":"playlist","entries":[null]}', "Multiple"],
    ['{"entries":[{},{}]}', "Multiple"],
    ["not json", "Invalid"],
    ["[1]", "Invalid"]
  ])("does not take %s as one video", (json, tag) => {
    assert.strictEqual(selectSingleVideo(json)._tag, tag)
  })
})

describe("measurement and frame plan", () => {
  it.each(["0", "-1", "NaN", "Infinity", "soon"])("refuses a duration of %s", (duration) => {
    assert.isTrue(Option.isNone(probeDuration(`{"format":{"duration":"${duration}"}}`)))
  })

  it("reads a finite duration", () => {
    assert.deepStrictEqual(probeDuration('{"format":{"duration":"24.5"}}'), Option.some(24.5))
  })

  it("covers the whole video with at most twelve frames", () => {
    assert.strictEqual(frameInterval(6), 2)
    assert.strictEqual(frameInterval(240), 20)
    assert.strictEqual(frameInterval(600), 50)
  })

  it("forces a demuxer by container and refuses other files", () => {
    assert.deepStrictEqual(demuxerFor("source.mp4"), Option.some("mov"))
    assert.deepStrictEqual(demuxerFor("source.webm"), Option.some("matroska"))
    assert.isTrue(Option.isNone(demuxerFor("source.m3u8")))
  })
})

const base = [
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

describe("tool arguments", () => {
  const url = "https://www.instagram.com/reel/Abc123/"

  it("passes yt-dlp exactly these arrays", () => {
    assert.deepStrictEqual(ytDlpArgs.metadata(url), [
      ...base,
      ...["--playlist-end", "2", "--retries", "2", "--extractor-retries", "1"],
      ...["--dump-single-json", "--skip-download", "--", url]
    ])
    assert.deepStrictEqual(ytDlpArgs.download("/j/source.info.json", "/j/source.%(ext)s", 200), [
      ...base,
      ...["--retries", "2", "--max-filesize", "200", "--match-filters", "!is_live"],
      ...["-f", "bestvideo[ext=mp4]/bestvideo/best", "-S", "res:720"],
      ...["-o", "/j/source.%(ext)s", "--load-info-json", "/j/source.info.json"]
    ])
    assert.deepStrictEqual(ytDlpArgs.captions("/j/source.info.json", "/j/source.%(ext)s"), [
      ...base,
      ...["--retries", "1", "--skip-download", "--write-subs", "--write-auto-subs"],
      ...["--sub-langs", "en,uk,ru,en-orig,uk-orig,ru-orig", "--sub-format", "vtt"],
      ...["-o", "/j/source.%(ext)s", "--load-info-json", "/j/source.info.json"]
    ])
    assert.deepStrictEqual(ytDlpArgs.comments(url, "/j/comments.%(ext)s"), [
      ...base,
      ...["--retries", "1", "--skip-download", "--write-info-json", "--write-comments"],
      ...["--extractor-args", "youtube:comment_sort=top;max_comments=50,40,10,2,2"],
      ...["-o", "/j/comments.%(ext)s", "--", url]
    ])
  })

  it("passes ffprobe and ffmpeg exactly these arrays", () => {
    assert.deepStrictEqual(ffprobeArgs("mov", "/j/source.mp4"), [
      ...["-v", "error", "-protocol_whitelist", "file,pipe", "-f", "mov"],
      ...["-show_entries", "format=duration", "-of", "json", "-i", "/j/source.mp4"]
    ])
    assert.deepStrictEqual(ffmpegArgs("matroska", "/j/source.webm", "/j/frame-%03d.jpg", 2.5), [
      ...["-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file,pipe"],
      ...["-f", "matroska", "-i", "/j/source.webm", "-map", "0:v:0", "-vf"],
      "fps=1/2.500,scale=w='min(768,iw)':h='min(768,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      ...["-frames:v", "12", "-q:v", "5", "/j/frame-%03d.jpg"]
    ])
  })
})

describe("stderr classification", () => {
  it.each([
    ["ERROR: HTTP Error 429: Too Many Requests", "rateLimited"],
    ["HTTP Error 403: Forbidden", "forbidden"],
    ["Instagram sent an empty media response. Use --cookies", "loginRequired"],
    ["ERROR: [youtube] x: Video unavailable", "unavailable"],
    ["Read timed out", "networkTimeout"],
    ["something about id4290", "failed"]
  ])("reads %s", (stderr, reason) => {
    assert.strictEqual(classifyStderr(stderr), reason)
  })
})

describe("captions and comments", () => {
  it("keeps only cue text, without tags, headers or rolling repeats", () => {
    const vtt = [
      "WEBVTT",
      "Kind: captions",
      "Language: uk",
      "",
      "NOTE not speech",
      "",
      "1",
      "00:00:00.000 --> 00:00:02.000 align:start",
      " ",
      "додаємо<00:00:01.000><c> 200</c> г борошна",
      "",
      "00:00:02.000 --> 00:00:04.000",
      "додаємо 200 г борошна",
      "200",
      "salt &amp; pepper"
    ].join("\r\n")
    assert.strictEqual(vttText(vtt), "додаємо 200 г борошна\n200\nsalt & pepper")
  })

  it("keeps the uploader's comments, pinned first and without repeats", () => {
    const info = Schema.decodeUnknownSync(CommentsInfo)(
      JSON.stringify({
        comments: [
          { text: "viewer guess", author_is_uploader: false, is_pinned: true },
          { text: "Bake for 20 minutes", author_is_uploader: true },
          { text: "Ingredients are below", author_is_uploader: true, is_pinned: true },
          { text: "Bake for 20 minutes", author_is_uploader: true }
        ]
      })
    )
    assert.deepStrictEqual(authorComments(info), [
      { pinned: true, text: "Ingredients are below" },
      { pinned: false, text: "Bake for 20 minutes" }
    ])
  })
})
