import {
  clipText,
  CommonsFile,
  OpenverseImageId,
  type PhotoCandidate,
  type PhotoCredit,
  type PhotoRef,
  type PhotoSearchResult,
  type PhotoSourceName
} from "@refood/domain"
import {
  Cache,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Layer,
  Match,
  Option,
  Redacted,
  Schema,
  Semaphore,
  Stream
} from "effect"
import { HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { commonsFileName, smallThumbnail } from "./CommonsFile.ts"
import { type FetchError, type FetchLimits, GuardedFetch } from "./GuardedFetch.ts"
import { textOfHtml } from "./Html.ts"
import { commonsLicense, type FoundLicense, openverseLicense } from "./License.ts"

/** Image types accepted from the web. The app sniffs the bytes again before decoding them. */
export const imageContentTypes: readonly string[] = ["image/jpeg", "image/png", "image/webp"]

/** The limits for downloading one image. */
export const imageFetchLimits = (maxBytes: number): FetchLimits => ({
  timeout: "20 seconds",
  maxBytes,
  contentTypes: imageContentTypes
})

/** The only hosts a found photo is downloaded from, after redirects too. */
export const photoMediaHosts: ReadonlySet<string> = new Set([
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
  "live.staticflickr.com"
])

/** The only hosts a preview is fetched from: the media hosts, and Openverse's thumbnail service. */
const photoPreviewHosts: ReadonlySet<string> = new Set([...photoMediaHosts, "api.openverse.org"])

/** How long a found photo is remembered, so that showing its preview does not ask its source again. */
const rememberedFor = Duration.minutes(10)

/** The most photos remembered, about fifteen searches. */
const rememberedPhotos = 500

/** Previews fetched at the same time, so that one sheet of them does not arrive as a burst. */
const previewsAtOnce = 6

const isMediaUrl = (address: string): boolean => {
  const url = URL.parse(address)
  return url?.protocol === "https:" && photoMediaHosts.has(url.hostname)
}

/** How long one source may take, all its requests together. */
export const photoSourceTimeout = Duration.seconds(8)

/** The largest answer read from a source's API. */
const maxAnswerBytes = 2 * 1024 * 1024

/** Candidates taken from one source. */
const perSource = 8

/**
 * One request to a source brought no usable answer. `reason` is a code that is safe to log; the
 * cause holds request URLs, so it is never logged.
 */
class AnswerFailed extends Data.TaggedError("AnswerFailed")<{
  readonly reason: string
  /** Set for a temporary refusal: the least the source asks to wait, zero when it names no time. */
  readonly retryAfter: Option.Option<Duration.Duration>
  readonly cause?: unknown
}> {}

const unusable = (reason: string, cause?: unknown) => new AnswerFailed({ reason, retryAfter: Option.none(), cause })

/** A source did not answer usefully. */
export class SourceUnavailable extends Data.TaggedError("SourceUnavailable")<{
  readonly source: PhotoSourceName
  /** A code that is safe to log, such as `status-503` or `timeout`. */
  readonly reason: string
  readonly cause: unknown
}> {}

/** MediaWiki's error codes for a refusal that passes by itself. */
const temporaryErrors: ReadonlySet<string> = new Set(["cirrussearch-too-busy-error", "maxlag", "ratelimited"])

/** The pauses before asking a busy source again, short enough to fit in `photoSourceTimeout`. */
const retryPauses: readonly Duration.Duration[] = [300, 900, 2500].map((millis) => Duration.millis(millis))

/** A source that asks for a longer wait than this is not asked again. */
const longestWait = Duration.seconds(5)

/** The wait a `Retry-After` header asks for, given in seconds or as a date; zero without one. */
const retryAfterOf = (header: string | undefined, now: number): Duration.Duration => {
  const text = header?.trim() ?? ""
  const millis = /^\d+$/u.test(text) ? Number(text) * 1000 : Date.parse(text) - now
  return Number.isFinite(millis) ? Duration.millis(Math.max(0, millis)) : Duration.zero
}

/** Repeats a read that was refused for the moment, after a growing pause, and fails at once otherwise. */
const askingAgain = <A, R>(
  request: Effect.Effect<A, AnswerFailed, R>,
  pauses: readonly Duration.Duration[] = retryPauses
): Effect.Effect<A, AnswerFailed, R> =>
  request.pipe(
    Effect.catch((failure) => {
      const [pause, ...later] = pauses
      return pause === undefined ||
        Option.isNone(failure.retryAfter) ||
        Duration.isGreaterThan(failure.retryAfter.value, longestWait)
        ? Effect.fail(failure)
        : Effect.sleep(Duration.max(pause, failure.retryAfter.value)).pipe(Effect.andThen(askingAgain(request, later)))
    })
  )

export interface PhotoSearchSettingsShape {
  /** Sent to every source, as Wikimedia's policy asks. */
  readonly userAgent: string
  /** TheMealDB supporter key. Without one that source is not asked. */
  readonly theMealDbKey: Option.Option<Redacted.Redacted>
}

export class PhotoSearchSettings extends Context.Service<PhotoSearchSettings, PhotoSearchSettingsShape>()(
  "@refood/importer/PhotoSearchSettings"
) {}

// What each source answers. Lists are read item by item, so one odd entry does not lose the rest.

const Items = Schema.Array(Schema.Unknown)
const MetadataValue = Schema.Struct({ value: Schema.String })
const CommonsPage = Schema.Struct({
  title: Schema.String,
  index: Schema.optional(Schema.Number),
  imageinfo: Schema.Tuple([
    Schema.Struct({
      url: Schema.String,
      thumburl: Schema.optional(Schema.String),
      descriptionurl: Schema.String,
      mime: Schema.String,
      extmetadata: Schema.Struct({
        License: Schema.optional(MetadataValue),
        Artist: Schema.optional(MetadataValue),
        NonFree: Schema.optional(MetadataValue)
      })
    })
  ])
})
// An answer with no `query` found nothing. MediaWiki reports failures as `error` with status 200.
const CommonsAnswer = Schema.Struct({
  error: Schema.optional(Schema.Struct({ code: Schema.String.check(Schema.isPattern(/^[\w-]{1,64}$/u)) })),
  query: Schema.optional(Schema.Struct({ pages: Items }))
})

const OpenverseImage = Schema.Struct({
  id: OpenverseImageId,
  title: Schema.optional(Schema.NullOr(Schema.String)),
  url: Schema.String,
  creator: Schema.optional(Schema.NullOr(Schema.String)),
  license: Schema.String,
  foreign_landing_url: Schema.String,
  thumbnail: Schema.optional(Schema.NullOr(Schema.String)),
  mature: Schema.optional(Schema.Boolean)
})
const OpenverseAnswer = Schema.Struct({ results: Items })

const SummaryAnswer = Schema.Struct({
  type: Schema.String,
  originalimage: Schema.optional(Schema.Struct({ source: Schema.String }))
})

const MealAnswer = Schema.Struct({ meals: Schema.NullOr(Items) })
const Meal = Schema.Struct({ strImageSource: Schema.String })

const readItems = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, items: readonly unknown[]) =>
  items.flatMap((item) => Option.toArray(Schema.decodeUnknownOption(schema)(item)))

/** The credit a license needs, or none when CC BY or CC BY-SA names no author. */
const creditFor = (license: FoundLicense, sourceUrl: string, author: string): PhotoCredit | undefined => {
  const name = clipText(author.replace(/\s+/gu, " ").trim(), 200, { ellipsis: "…" })
  if (license === "CC0" || license === "PD") {
    return { license, sourceUrl, author: name === "" ? Option.none() : Option.some(name) }
  }
  return name === "" ? undefined : { license, sourceUrl, author: name }
}

const commonsCandidate = (page: typeof CommonsPage.Type): PhotoCandidate | undefined => {
  const [info] = page.imageinfo
  const metadata = info.extmetadata
  const license = commonsLicense(metadata.License?.value ?? "", metadata.NonFree?.value)
  const file = Schema.decodeUnknownOption(CommonsFile)(page.title.replace(/^File:/u, ""))
  // A thumbnail is served as JPEG or PNG whatever the original is; without one the original must be.
  const imageUrl = info.thumburl ?? info.url
  if (license === undefined || Option.isNone(file) || !isMediaUrl(imageUrl)) {
    return undefined
  }
  if (info.thumburl === undefined && !imageContentTypes.includes(info.mime)) {
    return undefined
  }
  const credit = creditFor(license, info.descriptionurl, textOfHtml(metadata.Artist?.value ?? ""))
  return credit === undefined
    ? undefined
    : {
        ref: { _tag: "Commons", file: file.value },
        title: file.value,
        thumbnailUrl: smallThumbnail(imageUrl),
        imageUrl,
        credit
      }
}

const openverseCandidate = (image: typeof OpenverseImage.Type): PhotoCandidate | undefined => {
  const license = openverseLicense(image.license)
  if (license === undefined || image.mature === true || !isMediaUrl(image.url)) {
    return undefined
  }
  const credit = creditFor(license, image.foreign_landing_url, image.creator ?? "")
  return credit === undefined
    ? undefined
    : {
        ref: { _tag: "Openverse", imageId: image.id },
        title: image.title ?? "",
        thumbnailUrl: image.thumbnail ?? image.url,
        imageUrl: image.url,
        credit
      }
}

const refKey = (ref: PhotoRef): string =>
  Match.valueTags(ref, {
    Commons: ({ file }) => `commons:${file}`,
    Openverse: ({ imageId }) => `openverse:${imageId}`
  })

const unique = (candidates: readonly PhotoCandidate[]): readonly PhotoCandidate[] => [
  ...new Map(candidates.map((candidate) => [refKey(candidate.ref), candidate])).values()
]

/**
 * Finds openly licensed photos of a dish. One source failing or timing out does not fail the
 * search: it is named in `unavailable`. Search terms and URLs are kept out of spans and logs.
 */
export class PhotoSearch extends Context.Service<
  PhotoSearch,
  {
    readonly find: (dish: string) => Effect.Effect<PhotoSearchResult>
    /** Reads one photo from its source again; none when it is gone or its license is refused. */
    readonly resolve: (ref: PhotoRef) => Effect.Effect<Option.Option<PhotoCandidate>, SourceUnavailable>
    /**
     * The bytes of a found photo's small rendition, as the source sends them; none when the photo is
     * gone or refused. A photo `find` returned a moment ago is not looked up again.
     */
    readonly preview: (
      ref: PhotoRef,
      maxBytes: number
    ) => Effect.Effect<Option.Option<Uint8Array>, SourceUnavailable | FetchError>
    /** The bytes of the photo itself, from the media hosts only. */
    readonly download: (candidate: PhotoCandidate, maxBytes: number) => Effect.Effect<Uint8Array, FetchError>
  }
>()("@refood/importer/PhotoSearch") {
  static readonly layer = Layer.effect(
    PhotoSearch,
    Effect.gen(function* () {
      const settings = yield* PhotoSearchSettings
      const fetcher = yield* GuardedFetch
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", settings.userAgent))
      )

      /** The parsed answer of one GET, or none for a 404. */
      const getJson = <S extends Schema.Top & { readonly DecodingServices: never }>(
        schema: S,
        url: string,
        urlParams: Readonly<Record<string, string>> = {}
      ) =>
        Effect.gen(function* () {
          const response: HttpClientResponse.HttpClientResponse = yield* client
            .get(url, { urlParams })
            .pipe(Effect.mapError((cause) => unusable("network", cause)))
          const { status } = response
          if (status === 404) {
            return Option.none<S["Type"]>()
          }
          if (status < 200 || status > 299) {
            const now = yield* Clock.currentTimeMillis
            yield* Effect.fail(
              new AnswerFailed({
                reason: `status-${status.toString()}`,
                retryAfter:
                  status === 429 || status >= 500
                    ? Option.some(retryAfterOf(response.headers["retry-after"], now))
                    : Option.none()
              })
            )
          }
          const body = yield* response.stream.pipe(
            Stream.mapError((cause) => unusable("network", cause)),
            Stream.runFoldEffect(
              () => ({ size: 0, chunks: new Array<Uint8Array>() }),
              (read, chunk) => {
                const size = read.size + chunk.length
                if (size > maxAnswerBytes) {
                  return Effect.fail(unusable("too-large"))
                }
                read.chunks.push(chunk)
                return Effect.succeed({ size, chunks: read.chunks })
              }
            )
          )
          const text = new TextDecoder().decode(Buffer.concat(body.chunks))
          return Option.some(
            yield* Schema.decodeUnknownEffect(Schema.fromJsonString(schema))(text).pipe(
              Effect.mapError((cause) => unusable("unreadable", cause))
            )
          )
        }).pipe(Effect.provideService(HttpClient.TracerDisabledWhen, () => true))

      const commons = (params: Readonly<Record<string, string>>) =>
        askingAgain(
          Effect.gen(function* () {
            const answer = yield* getJson(CommonsAnswer, "https://commons.wikimedia.org/w/api.php", {
              action: "query",
              format: "json",
              formatversion: "2",
              prop: "imageinfo",
              iiprop: "url|mime|extmetadata",
              iiurlwidth: "1920",
              iiextmetadatafilter: "License|Artist|NonFree",
              ...params
            })
            const found = yield* Effect.fromOption(answer, () => unusable("status-404"))
            if (found.error !== undefined) {
              yield* Effect.fail(
                new AnswerFailed({
                  reason: found.error.code,
                  retryAfter: temporaryErrors.has(found.error.code) ? Option.some(Duration.zero) : Option.none()
                })
              )
            }
            const pages = readItems(CommonsPage, found.query?.pages ?? [])
            return pages
              .toSorted((left, right) => (left.index ?? 0) - (right.index ?? 0))
              .flatMap((page) => commonsCandidate(page) ?? [])
          })
        )

      /** The Commons records of files another source pointed at. */
      const commonsFiles = (names: readonly string[]) => {
        const files = [...new Set(readItems(CommonsFile, names))].slice(0, perSource)
        return files.length === 0
          ? Effect.succeed<readonly PhotoCandidate[]>([])
          : commons({ titles: files.map((file) => `File:${file}`).join("|") })
      }

      const wikipediaFiles = (language: "en" | "uk", dish: string) =>
        getJson(
          SummaryAnswer,
          `https://${language}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(dish.replaceAll(" ", "_"))}`
        ).pipe(
          Effect.map((answer) =>
            Option.match(answer, {
              onNone: () => [],
              onSome: (page) => {
                const source = page.originalimage?.source
                const file = page.type === "standard" && source !== undefined ? commonsFileName(source) : undefined
                return file === undefined ? [] : [file]
              }
            })
          )
        )

      const openverseImages = "https://api.openverse.org/v1/images/"

      const searches: Readonly<
        Record<PhotoSourceName, (dish: string) => Effect.Effect<readonly PhotoCandidate[], AnswerFailed>>
      > = {
        wikipedia: (dish) =>
          Effect.all([wikipediaFiles("uk", dish), wikipediaFiles("en", dish)], { concurrency: 2 }).pipe(
            Effect.flatMap((found) => commonsFiles(found.flat()))
          ),
        wikimediaCommons: (dish) =>
          commons({
            generator: "search",
            gsrsearch: `filetype:bitmap ${dish}`,
            gsrnamespace: "6",
            gsrlimit: perSource.toString()
          }),
        theMealDb: (dish) =>
          Option.match(settings.theMealDbKey, {
            onNone: () => Effect.succeed<readonly PhotoCandidate[]>([]),
            // TheMealDB states no license for its images, so only those it took from Commons count.
            onSome: (key) =>
              getJson(
                MealAnswer,
                `https://www.themealdb.com/api/json/v1/${encodeURIComponent(Redacted.value(key))}/search.php`,
                { s: dish }
              ).pipe(
                Effect.flatMap((answer) =>
                  Option.match(answer, {
                    onNone: () => Effect.fail(unusable("status-404")),
                    onSome: ({ meals }) =>
                      commonsFiles(
                        readItems(Meal, meals ?? []).flatMap((meal) => commonsFileName(meal.strImageSource) ?? [])
                      )
                  })
                )
              )
          }),
        openverse: (dish) =>
          getJson(OpenverseAnswer, openverseImages, {
            q: dish,
            license: "cc0,pdm,by,by-sa",
            mature: "false",
            page_size: (perSource * 2).toString()
          }).pipe(
            Effect.flatMap((answer) => Effect.fromOption(answer, () => unusable("status-404"))),
            Effect.map(({ results }) =>
              readItems(OpenverseImage, results)
                .flatMap((image) => openverseCandidate(image) ?? [])
                .slice(0, perSource)
            )
          )
      }

      const bounded = <A>(source: PhotoSourceName, effect: Effect.Effect<A, AnswerFailed>) =>
        effect.pipe(
          Effect.timeout(photoSourceTimeout),
          Effect.mapError(
            (cause) =>
              new SourceUnavailable({
                source,
                reason: cause._tag === "AnswerFailed" ? cause.reason : "timeout",
                cause
              })
          )
        )

      const resolve = Effect.fn("PhotoSearch.resolve")((ref: PhotoRef) =>
        Match.valueTags(ref, {
          Commons: ({ file }) =>
            bounded(
              "wikimediaCommons",
              commons({ titles: `File:${file}` }).pipe(Effect.map((found) => Option.fromNullishOr(found[0])))
            ),
          Openverse: ({ imageId }) =>
            bounded(
              "openverse",
              getJson(OpenverseImage, `${openverseImages}${encodeURIComponent(imageId)}/`).pipe(
                Effect.map(Option.flatMap((image) => Option.fromNullishOr(openverseCandidate(image))))
              )
            )
        })
      )

      /** The photos recently found or looked up. A failed lookup is not kept. */
      const remembered = yield* Cache.makeWith(resolve, {
        capacity: rememberedPhotos,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? rememberedFor : Duration.zero)
      })
      const previews = yield* Semaphore.make(previewsAtOnce)

      const find = Effect.fn("PhotoSearch.find")(function* (dish: string) {
        const outcomes = yield* Effect.forEach(
          ["wikipedia", "wikimediaCommons", "theMealDb", "openverse"] as const,
          (source) =>
            bounded(source, searches[source](dish)).pipe(
              Effect.map((candidates) => ({ candidates, unavailable: new Array<PhotoSourceName>() })),
              Effect.catch(({ reason }) =>
                Effect.logWarning("A photo source did not answer", { source, reason }).pipe(
                  Effect.as({ candidates: new Array<PhotoCandidate>(), unavailable: [source] })
                )
              )
            ),
          { concurrency: 4 }
        )
        const candidates = unique(outcomes.flatMap((outcome) => outcome.candidates))
        yield* Effect.forEach(candidates, (candidate) => Cache.set(remembered, candidate.ref, Option.some(candidate)), {
          discard: true
        })
        return { candidates, unavailable: outcomes.flatMap((outcome) => outcome.unavailable) }
      })

      /** One image from `hosts` only, redirects included. */
      const fetchImage = (url: string, hosts: ReadonlySet<string>, maxBytes: number) =>
        fetcher
          .get(url, { ...imageFetchLimits(maxBytes), hosts, userAgent: settings.userAgent })
          .pipe(Effect.map((fetched) => fetched.body))

      const preview = Effect.fn("PhotoSearch.preview")(
        function* (ref: PhotoRef, maxBytes: number) {
          const found = yield* Cache.get(remembered, ref)
          if (Option.isNone(found)) {
            return Option.none<Uint8Array>()
          }
          const fetched = fetchImage(found.value.thumbnailUrl, photoPreviewHosts, maxBytes)
          return Option.some(yield* previews.withPermit(fetched))
        },
        // The error's tag and codes only: its cause holds URLs.
        Effect.tapError((error) =>
          Effect.logWarning("A photo preview failed", {
            error: error._tag,
            reason: "reason" in error ? error.reason : undefined,
            status: "status" in error ? error.status : undefined
          })
        )
      )

      const download = Effect.fn("PhotoSearch.download")((candidate: PhotoCandidate, maxBytes: number) =>
        fetchImage(candidate.imageUrl, photoMediaHosts, maxBytes)
      )

      return PhotoSearch.of({ find, resolve, preview, download })
    })
  )
}
