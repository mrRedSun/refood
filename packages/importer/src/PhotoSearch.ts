import {
  clipText,
  CommonsFile,
  causeOfStatus,
  type Dish,
  fittingArticle,
  fittingPhotos,
  fittingPlainPhotos,
  OpenverseImageId,
  type PhotoCandidate,
  type PhotoCredit,
  type PhotoRef,
  type PhotoSearchResult,
  PhotoSourceAnswers,
  PhotoSourceName,
  type PixabayPhotoId,
  outageAnnotations,
  type SearchName,
  searchNames,
  searchWords,
  ServiceCause
} from "@refood/domain"
import {
  Cache,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Equal,
  Exit,
  Hash,
  Layer,
  Match,
  Option,
  Redacted,
  Schema,
  Semaphore,
  Stream
} from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest, type HttpClientResponse } from "effect/http"
import { createHash } from "node:crypto"
import { commonsFileName, smallThumbnail } from "./CommonsFile.ts"
import { type FetchError, FetchFailed, type FetchLimits, GuardedFetch } from "./GuardedFetch.ts"
import { textOfHtml } from "./Html.ts"
import { commonsLicense, type FoundLicense, openverseLicense } from "./License.ts"
import {
  isOffered,
  PixabayAnswer,
  pixabayCandidate,
  pixabayFilters,
  pixabayMediaHosts,
  PixabayPhoto,
  pixabaySearchParams,
  rankedPixabay,
  wideFirst
} from "./Pixabay.ts"
import { makeSourceLimits, retryAfterOf } from "./SourceLimits.ts"

/** Image types accepted from the web. The app sniffs the bytes again before decoding them. */
export const imageContentTypes: readonly string[] = ["image/jpeg", "image/png", "image/webp"]

/** The limits for downloading one image. */
export const imageFetchLimits = (maxBytes: number): FetchLimits => ({
  timeout: "20 seconds",
  maxBytes,
  contentTypes: imageContentTypes
})

/** The only hosts an openly licensed photo is downloaded from, after redirects too. */
export const photoMediaHosts: ReadonlySet<string> = new Set([
  "upload.wikimedia.org",
  "thumb.wikimedia.org",
  "live.staticflickr.com"
])

/** The only hosts such a preview is fetched from: those, and Openverse's thumbnail service. */
const photoPreviewHosts: ReadonlySet<string> = new Set([...photoMediaHosts, "api.openverse.org"])

/** The hosts one photo's files may come from. A Pixabay photo's come from Pixabay alone. */
const hostsOf = (ref: PhotoRef) =>
  Match.valueTags(ref, {
    Commons: () => ({ preview: photoPreviewHosts, download: photoMediaHosts }),
    Openverse: () => ({ preview: photoPreviewHosts, download: photoMediaHosts }),
    Pixabay: () => ({ preview: pixabayMediaHosts, download: pixabayMediaHosts })
  })

/** How long a source's complete answer to a search is kept and given to the next equal search. */
const answersKeptFor = Duration.days(1)

/** The most answers kept of each kind. */
const keptAnswers = 500

/** The answers of Pixabay as they are kept: what is read of each photo, and nothing of the request. */
const KeptPhotos = Schema.fromJsonString(Schema.Array(PixabayPhoto))

/** The statuses of an image address that has stopped working. */
const goneStatuses: ReadonlySet<number> = new Set([400, 403, 404, 410])

/** A token is renewed this long before Openverse ends it. */
const tokenMargin = Duration.minutes(1)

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

/**
 * How long one source may take. Reading the Commons records of the files that Wikipedia and
 * TheMealDB lead to is one more step for both, with the same limit of its own.
 */
export const photoSourceTimeout = Duration.seconds(8)

/** The largest answer read from a source's API. */
const maxAnswerBytes = 2 * 1024 * 1024

/** Candidates taken from one source. */
const perSource = 8

/** Articles one Wikipedia search looks at. A fitting one is near the top or not there. */
const articlesPerSearch = 4

/**
 * One request to a source brought no usable answer. `reason` is a code that is safe to log; the
 * cause holds request URLs, so it is never logged.
 */
class AnswerFailed extends Data.TaggedError("AnswerFailed")<{
  readonly reason: string
  /** Whose side it is on. */
  readonly outage: ServiceCause
  /** Set for a temporary refusal: the least the source asks to wait, zero when it names no time. */
  readonly retryAfter: Option.Option<Duration.Duration>
  readonly cause?: unknown
}> {}

const refused = ServiceCause.cases.Refused.make({})
const silent = ServiceCause.cases.Silent.make({})
const busy = ServiceCause.cases.Busy.make({})

/** An answer refood cannot use: its own side unless `outage` says otherwise. */
const unusable = (reason: string, cause?: unknown, outage: ServiceCause = refused) =>
  new AnswerFailed({ reason, outage, retryAfter: Option.none(), cause })

/** A source did not answer usefully. */
export class SourceUnavailable extends Data.TaggedError("SourceUnavailable")<{
  readonly source: PhotoSourceName
  /** A code that is safe to log, such as `status-503` or `timeout`. */
  readonly reason: string
  readonly outage: ServiceCause
  readonly cause: unknown
}> {}

/**
 * MediaWiki's error codes for a refusal that passes by itself. `ratelimited` is not one: like a 429,
 * it pauses the source.
 */
const temporaryErrors: ReadonlySet<string> = new Set(["cirrussearch-too-busy-error", "maxlag"])

/** The pauses before asking a busy source again, short enough to fit in `photoSourceTimeout`. */
const retryPauses: readonly Duration.Duration[] = [300, 900, 2500].map((millis) => Duration.millis(millis))

/** A source that asks for a longer wait than this is not asked again. */
const longestWait = Duration.seconds(5)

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
  /** A registered Openverse client, with its higher limits. Without one Openverse is asked anonymously. */
  readonly openverse: Option.Option<{
    readonly clientId: Redacted.Redacted
    readonly clientSecret: Redacted.Redacted
  }>
  /** Pixabay API key. Without one that source is not asked. */
  readonly pixabayKey: Option.Option<Redacted.Redacted>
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
const WikiAnswer = Schema.Struct({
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
const OpenverseToken = Schema.Struct({
  access_token: Schema.RedactedFromValue(Schema.NonEmptyString),
  expires_in: Schema.Number
})

const Article = Schema.Struct({ title: Schema.String, index: Schema.Number, pageimage: CommonsFile })

const MealAnswer = Schema.Struct({ meals: Schema.NullOr(Items) })
const Meal = Schema.Struct({ strImageSource: Schema.String })

const readItems = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S, items: readonly unknown[]) =>
  items.flatMap((item) => Option.toArray(Schema.decodeUnknownOption(schema)(item)))

/** The credit a license needs, or none when one that needs an author names none. */
const creditFor = (license: FoundLicense | "Pixabay", sourceUrl: string, author: string): PhotoCredit | undefined => {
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

const pixabayCredited = (photo: PixabayPhoto): PhotoCandidate | undefined => {
  if (!isOffered(photo)) {
    return undefined
  }
  const credit = creditFor("Pixabay", photo.pageURL, photo.user)
  return credit === undefined ? undefined : pixabayCandidate(photo, credit)
}

const refKey = (ref: PhotoRef): string =>
  Match.valueTags(ref, {
    Commons: ({ file }) => `commons:${file}`,
    Openverse: ({ imageId }) => `openverse:${imageId}`,
    Pixabay: ({ photoId }) => `pixabay:${photoId.toString()}`
  })

/**
 * Who a search is for, and what it is by. A Member who looks for a Recipe's photo asks every source:
 * `picker` by the dish's names, `words` by words typed for it. A suggestion asks Pixabay only when
 * the sources before it have no fitting photo, and a later try, which no person asked for, only
 * reads what Pixabay already answered. Pixabay is asked for the core of a dish's name, and for typed
 * words as they are.
 */
export type PhotoUse = "picker" | "words" | "suggestion" | "retry"

/** What the finder found: its candidates, and how long until a source that refused may be asked. */
export interface Found extends PhotoSearchResult {
  /**
   * Those of `candidates` that show the dish: by its exact name, or, for a suggestion or a later try
   * that found none by it, by the first plainer name that has any.
   */
  readonly fitting: readonly PhotoCandidate[]
  /** Zero unless every source that did not answer asked to be left alone for a while. */
  readonly retryAfter: Duration.Duration
}

/**
 * A search as its source is asked, equal to another that differs only in case or the space around
 * it, so that both are answered from one request.
 */
class SearchText implements Equal.Equal {
  readonly text: string
  private readonly key: string

  constructor(dish: string) {
    this.text = dish.trim()
    this.key = this.text.normalize("NFC").toLowerCase()
  }

  [Equal.symbol](that: Equal.Equal): boolean {
    return that instanceof SearchText && that.key === this.key
  }

  [Hash.symbol](): number {
    return Hash.string(this.key)
  }
}

/** A source that did not answer, and whose side that is on. */
interface Unanswered {
  readonly source: PhotoSourceName
  readonly outage: ServiceCause
}

/** The one cause a Member is told of: an outside one when there is one, which waiting can help. */
const toTell = (causes: readonly ServiceCause[]): ServiceCause | undefined =>
  causes.find((cause) => cause._tag !== "Refused") ?? causes[0]

/** One of the dish's names as it is looked up: what is asked, and which found photos show it. */
interface Round {
  /** The names Wikipedia is asked by. */
  readonly names: readonly SearchName[]
  /** What the other sources are asked. */
  readonly search: SearchText
  readonly pixabayFor: SearchText
  /**
   * Openverse allows ten searches a day without a registered client, so without one only the exact
   * name goes there. A registered client has 10,000 a day, so plainer names go there too.
   */
  readonly openverse: boolean
  readonly fit: (candidates: readonly PhotoCandidate[]) => readonly PhotoCandidate[]
  /** Pixabay's answer, those that show the dish apart from those only to choose from. */
  readonly rank: (candidates: readonly PhotoCandidate[]) => {
    readonly fitting: readonly PhotoCandidate[]
    readonly others: readonly PhotoCandidate[]
  }
}

/** The answers of one kind of lookup, shared by equal ones at the same time. A failure is not kept. */
const kept = <K, A, E, R>(lookup: (key: K) => Effect.Effect<A, E, R>) =>
  Cache.makeWith(lookup, {
    capacity: keptAnswers,
    timeToLive: (exit) => (Exit.isSuccess(exit) ? answersKeptFor : Duration.zero)
  })

const unique = (candidates: readonly PhotoCandidate[]): readonly PhotoCandidate[] => [
  ...new Map(candidates.map((candidate) => [refKey(candidate.ref), candidate])).values()
]

/**
 * Finds freely licensed photos of a dish. One source failing or timing out does not fail the
 * search: it is named in `unavailable`. Search terms and URLs are kept out of spans and logs.
 */
export class PhotoSearch extends Context.Service<
  PhotoSearch,
  {
    readonly find: (dish: Dish, use: PhotoUse) => Effect.Effect<Found>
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
      const answers = yield* PhotoSourceAnswers
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.setHeader("user-agent", settings.userAgent))
      )

      const limits = yield* makeSourceLimits

      /** The parsed answer of one request, or none for a 404. A 429 pauses its host. */
      const read = <S extends Schema.Top & { readonly DecodingServices: never }>(
        schema: S,
        request: HttpClientRequest.HttpClientRequest
      ) => {
        const { hostname } = new URL(request.url)
        const exchange = Effect.gen(function* () {
          const response: HttpClientResponse.HttpClientResponse = yield* client
            .execute(request)
            .pipe(Effect.mapError((cause) => unusable("network", cause, silent)))
          const { status } = response
          if (status === 404) {
            return Option.none<S["Type"]>()
          }
          if (status < 200 || status > 299) {
            // Pixabay says when its limit starts again in a header of its own, in seconds from now.
            const reset = hostname === "pixabay.com" ? response.headers["x-ratelimit-reset"] : undefined
            const header = reset ?? response.headers["retry-after"]
            if (status === 429) {
              yield* limits.pause(hostname, header)
            }
            const now = yield* Clock.currentTimeMillis
            yield* Effect.fail(
              new AnswerFailed({
                reason: `status-${status.toString()}`,
                outage: causeOfStatus(status),
                retryAfter: status >= 500 ? Option.some(retryAfterOf(header, now)) : Option.none()
              })
            )
          }
          const body = yield* response.stream.pipe(
            Stream.mapError((cause) => unusable("network", cause, silent)),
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
        })
        return limits.send(hostname, exchange).pipe(
          Effect.catchTag("SourcePaused", () => Effect.fail(unusable("paused", undefined, busy))),
          Effect.provideService(HttpClient.TracerDisabledWhen, () => true)
        )
      }

      const get = (url: string, urlParams: Readonly<Record<string, string>> = {}) =>
        HttpClientRequest.get(url, { urlParams })

      /** One read of a MediaWiki API, asked again a few times while it is busy. */
      const wiki = (url: string, params: Readonly<Record<string, string>>) =>
        askingAgain(
          Effect.gen(function* () {
            const answer = yield* read(
              WikiAnswer,
              get(url, { action: "query", format: "json", formatversion: "2", ...params })
            )
            const found = yield* Effect.fromOption(answer, () => unusable("status-404"))
            if (found.error !== undefined) {
              if (found.error.code === "ratelimited") {
                yield* limits.pause(new URL(url).hostname, undefined)
              }
              yield* Effect.fail(
                new AnswerFailed({
                  reason: found.error.code,
                  outage: found.error.code === "ratelimited" || temporaryErrors.has(found.error.code) ? busy : refused,
                  retryAfter: temporaryErrors.has(found.error.code) ? Option.some(Duration.zero) : Option.none()
                })
              )
            }
            return found.query?.pages ?? []
          })
        )

      const commons = (params: Readonly<Record<string, string>>) =>
        wiki("https://commons.wikimedia.org/w/api.php", {
          prop: "imageinfo",
          iiprop: "url|mime|extmetadata",
          iiurlwidth: "1920",
          iiextmetadatafilter: "License|Artist|NonFree",
          ...params
        }).pipe(
          Effect.map((pages) =>
            readItems(CommonsPage, pages)
              .toSorted((left, right) => (left.index ?? 0) - (right.index ?? 0))
              .flatMap((page) => commonsCandidate(page) ?? [])
          )
        )

      /**
       * The lead images of the articles about the dish that its Wikipedia's search finds. The file
       * may be one that Wikipedia hosts itself; Commons then has no record of it.
       */
      const wikipediaFiles = ({ language, text }: SearchName) =>
        wiki(`https://${language}.wikipedia.org/w/api.php`, {
          generator: "search",
          gsrsearch: text,
          gsrnamespace: "0",
          gsrlimit: articlesPerSearch.toString(),
          prop: "pageimages",
          piprop: "name",
          pilicense: "free"
        }).pipe(
          Effect.map((pages) =>
            readItems(Article, pages)
              .filter((article) => fittingArticle(text, article.title))
              .toSorted((left, right) => left.index - right.index)
              .map((article) => article.pageimage.replaceAll("_", " "))
          )
        )

      // TheMealDB states no license for its images, so only those it took from Commons count.
      const theMealDbFiles = (dish: string) =>
        Option.match(settings.theMealDbKey, {
          onNone: () => Effect.succeed<string[]>([]),
          onSome: (key) =>
            read(
              MealAnswer,
              get(`https://www.themealdb.com/api/json/v1/${encodeURIComponent(Redacted.value(key))}/search.php`, {
                s: dish
              })
            ).pipe(
              Effect.flatMap((answer) =>
                Option.match(answer, {
                  onNone: () => Effect.fail(unusable("status-404")),
                  onSome: ({ meals }) =>
                    Effect.succeed(
                      readItems(Meal, meals ?? [])
                        .flatMap((meal) => commonsFileName(meal.strImageSource) ?? [])
                        .slice(0, perSource)
                    )
                })
              )
            )
        })

      const openverseImages = "https://api.openverse.org/v1/images/"

      /** How a request reaches Openverse: as it is, or with a registered client's token. */
      const openverseRead = yield* Option.match(settings.openverse, {
        onNone: () => Effect.succeed(read),
        onSome: ({ clientId, clientSecret }) =>
          Effect.gen(function* () {
            /** A token for the registered client. A failure keeps no cause: the request holds the secret. */
            const requestToken = (grant: "client_credentials") =>
              read(
                OpenverseToken,
                HttpClientRequest.post("https://api.openverse.org/v1/auth_tokens/token/").pipe(
                  HttpClientRequest.bodyUrlParams({
                    grant_type: grant,
                    client_id: Redacted.value(clientId),
                    client_secret: Redacted.value(clientSecret)
                  })
                )
              ).pipe(
                Effect.flatMap((answer) => Effect.fromOption(answer, () => unusable("status-404"))),
                Effect.mapError(({ outage, reason, retryAfter }) => new AnswerFailed({ outage, reason, retryAfter }))
              )
            const tokens = yield* Cache.makeWith(requestToken, {
              capacity: 1,
              timeToLive: (exit) =>
                Exit.isSuccess(exit)
                  ? Duration.max(Duration.zero, Duration.subtract(Duration.seconds(exit.value.expires_in), tokenMargin))
                  : Duration.zero
            })
            return <S extends Schema.Top & { readonly DecodingServices: never }>(
              schema: S,
              anonymous: HttpClientRequest.HttpClientRequest
            ) =>
              Cache.get(tokens, "client_credentials").pipe(
                Effect.flatMap((token) => read(schema, HttpClientRequest.bearerToken(anonymous, token.access_token))),
                // A token Openverse no longer takes is asked for anew by the next request.
                Effect.tapError((failure) =>
                  failure.reason === "status-401" ? Cache.invalidate(tokens, "client_credentials") : Effect.void
                )
              )
          })
      })

      /**
       * One request to the Pixabay API, the only one that carries its key, in the address. It is
       * never traced (`read`), no redirect is followed, and a failure keeps no cause, which would
       * hold the request and with it the key.
       */
      const askPixabay = (key: Redacted.Redacted, params: Readonly<Record<string, string>>) =>
        read(PixabayAnswer, get("https://pixabay.com/api/", { key: Redacted.value(key), ...params })).pipe(
          Effect.mapError(({ outage, reason, retryAfter }) => new AnswerFailed({ outage, reason, retryAfter })),
          Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
          Effect.flatMap((answer) => Effect.fromOption(answer, () => unusable("status-404"))),
          Effect.map(({ hits }) => readItems(PixabayPhoto, hits))
        )

      /**
       * The photos Pixabay answers to `params`. Its terms ask for an answer to be kept for a day, so
       * a kept one is given again, and with `never` nothing else is. `again` asks whatever is kept.
       */
      const pixabayAnswer = Effect.fnUntraced(function* (
        key: Redacted.Redacted,
        params: Readonly<Record<string, string>>,
        ask: "ifNotKept" | "again" | "never"
      ) {
        const request = createHash("sha256").update(new URLSearchParams(params).toString()).digest("hex")
        const now = yield* Clock.currentTimeMillis
        if (ask !== "again") {
          const found = Option.flatMap(yield* answers.read(request, now), Schema.decodeUnknownOption(KeptPhotos))
          if (Option.isSome(found)) {
            return found.value
          }
        }
        if (ask === "never") {
          return []
        }
        const photos = yield* askPixabay(key, params)
        const answered = yield* Clock.currentTimeMillis
        const until = answered + Duration.toMillis(answersKeptFor)
        yield* answers.keep(request, Schema.encodeSync(KeptPhotos)(photos), until, answered)
        return photos
      })

      const pixabayPhotos = (text: string, ask: "ifNotKept" | "never") =>
        Option.match(Option.all([settings.pixabayKey, pixabaySearchParams(text.normalize("NFC").toLowerCase())]), {
          onNone: () => Effect.succeed(new Array<PhotoCandidate>()),
          onSome: ([key, params]) =>
            pixabayAnswer(key, params, ask).pipe(
              Effect.map((photos) => wideFirst(photos).flatMap((photo) => pixabayCredited(photo) ?? []))
            )
        })

      const pixabayPhoto = (photoId: PixabayPhotoId, ask: "ifNotKept" | "again") =>
        Option.match(settings.pixabayKey, {
          onNone: () => Effect.succeed(Option.none<PhotoCandidate>()),
          onSome: (key) =>
            pixabayAnswer(key, { ...pixabayFilters, id: photoId.toString() }, ask).pipe(
              Effect.map((photos) =>
                Option.fromNullishOr(
                  photos.filter((photo) => photo.id === photoId).flatMap((photo) => pixabayCredited(photo) ?? [])[0]
                )
              )
            )
        })

      // Nothing is held in memory, where it could outlive the day: equal searches under way share one.
      const pixabaySearch = yield* Cache.makeWith((search: SearchText) => pixabayPhotos(search.text, "ifNotKept"), {
        capacity: keptAnswers,
        timeToLive: () => Duration.zero
      })
      const commonsSearch = yield* kept((search: SearchText) =>
        commons({
          generator: "search",
          gsrsearch: `filetype:bitmap ${search.text}`,
          gsrnamespace: "6",
          gsrlimit: perSource.toString()
        })
      )
      const openverseSearch = yield* kept((search: SearchText) =>
        openverseRead(
          OpenverseAnswer,
          get(openverseImages, {
            q: search.text,
            license: "cc0,pdm,by,by-sa",
            mature: "false",
            excluded_source: "wikimedia",
            page_size: (perSource * 2).toString()
          })
        ).pipe(
          Effect.flatMap((answer) => Effect.fromOption(answer, () => unusable("status-404"))),
          Effect.map(({ results }) =>
            readItems(OpenverseImage, results)
              .flatMap((image) => openverseCandidate(image) ?? [])
              .slice(0, perSource)
          )
        )
      )
      const wikipediaEnglish = yield* kept((search: SearchText) =>
        wikipediaFiles({ language: "en", text: search.text })
      )
      const wikipediaUkrainian = yield* kept((search: SearchText) =>
        wikipediaFiles({ language: "uk", text: search.text })
      )

      /** The files the first of the dish's names leads to, each name asked on its own Wikipedia. */
      const wikipediaLeads = (names: readonly SearchName[]): Effect.Effect<readonly string[], AnswerFailed> => {
        const [name, ...later] = names
        if (name === undefined) {
          return Effect.succeed([])
        }
        const leads = name.language === "uk" ? wikipediaUkrainian : wikipediaEnglish
        return Cache.get(leads, new SearchText(name.text)).pipe(
          Effect.flatMap((files) => (files.length > 0 ? Effect.succeed(files) : wikipediaLeads(later)))
        )
      }
      const theMealDbLeads = yield* kept((search: SearchText) => theMealDbFiles(search.text))
      /** The Commons records of the files other sources pointed at, by the titles asked for. */
      const commonsRecords = yield* kept((titles: string) => commons({ titles }))

      const reasonOf = (cause: AnswerFailed | { readonly _tag: "TimeoutError" }): string =>
        cause._tag === "AnswerFailed" ? cause.reason : "timeout"
      const outageOf = (cause: AnswerFailed | { readonly _tag: "TimeoutError" }): ServiceCause =>
        cause._tag === "AnswerFailed" ? cause.outage : silent

      const bounded = <A>(source: PhotoSourceName, effect: Effect.Effect<A, AnswerFailed>) =>
        effect.pipe(
          Effect.timeout(photoSourceTimeout),
          Effect.mapError(
            (cause) => new SourceUnavailable({ source, reason: reasonOf(cause), outage: outageOf(cause), cause })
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
              openverseRead(OpenverseImage, get(`${openverseImages}${encodeURIComponent(imageId)}/`)).pipe(
                Effect.map(Option.flatMap((image) => Option.fromNullishOr(openverseCandidate(image))))
              )
            ),
          Pixabay: ({ photoId }) => bounded("pixabay", pixabayPhoto(photoId, "ifNotKept"))
        })
      )

      /** The photos recently found or looked up. A failed lookup is not kept. */
      const remembered = yield* Cache.makeWith(resolve, {
        capacity: rememberedPhotos,
        timeToLive: (exit) => (Exit.isSuccess(exit) ? rememberedFor : Duration.zero)
      })
      const previews = yield* Semaphore.make(previewsAtOnce)

      const warnUnanswered = (source: PhotoSourceName, reason: string, outage: ServiceCause) =>
        Effect.logWarning("A photo source did not answer", { source, reason, ...outageAnnotations("photos", outage) })

      /** What one source found, or nothing and its name when it did not answer. */
      const answered = <A>(source: PhotoSourceName, effect: Effect.Effect<readonly A[], AnswerFailed>) =>
        bounded(source, effect).pipe(
          Effect.map((found) => ({ found, unavailable: new Array<Unanswered>() })),
          Effect.catch(({ outage, reason }) =>
            warnUnanswered(source, reason, outage).pipe(
              Effect.as({ found: new Array<A>(), unavailable: [{ source, outage }] })
            )
          )
        )

      const nothing = <A>() => Effect.succeed({ found: new Array<A>(), unavailable: new Array<Unanswered>() })

      /**
       * `answered`, unless the source did not answer by an earlier name of this lookup: waiting for it
       * again would use up the lookup's time.
       */
      const askedUnless = <A>(
        silent: ReadonlyMap<PhotoSourceName, ServiceCause>,
        source: PhotoSourceName,
        effect: Effect.Effect<readonly A[], AnswerFailed>
      ) => (silent.has(source) ? nothing<A>() : answered(source, effect))

      /**
       * The photos Wikipedia and TheMealDB lead to. Both name Commons files, so one request reads the
       * records of them all.
       */
      const linked = Effect.fnUntraced(function* (
        names: readonly SearchName[],
        search: SearchText,
        silent: ReadonlyMap<PhotoSourceName, ServiceCause>
      ) {
        const [wikipedia, theMealDb] = yield* Effect.all(
          [
            askedUnless(silent, "wikipedia", wikipediaLeads(names)),
            askedUnless(silent, "theMealDb", Cache.get(theMealDbLeads, search))
          ],
          { concurrency: 2 }
        )
        const unavailable = [...wikipedia.unavailable, ...theMealDb.unavailable]
        const files = [...new Set(readItems(CommonsFile, [...wikipedia.found, ...theMealDb.found]))]
        const none = new Array<PhotoCandidate>()
        if (files.length === 0) {
          return { first: none, rest: none, unavailable }
        }
        const leading: readonly PhotoSourceName[] = [
          ...(wikipedia.found.length > 0 ? ["wikipedia" as const] : []),
          ...(theMealDb.found.length > 0 ? ["theMealDb" as const] : [])
        ]
        const titles = files
          .map((file) => `File:${file}`)
          .toSorted()
          .join("|")
        return yield* Cache.get(commonsRecords, titles).pipe(
          Effect.timeout(photoSourceTimeout),
          Effect.map((records) => {
            const fromWikipedia = new Set(wikipedia.found)
            const isLead = ({ ref }: PhotoCandidate) => ref._tag === "Commons" && fromWikipedia.has(ref.file)
            return {
              first: records.filter(isLead).map((record) => ({ ...record, articleLead: true })),
              rest: records.filter((record) => !isLead(record)),
              unavailable
            }
          }),
          Effect.catch((cause) =>
            Effect.forEach(leading, (source) => warnUnanswered(source, reasonOf(cause), outageOf(cause)), {
              discard: true
            }).pipe(
              Effect.as({
                first: none,
                rest: none,
                unavailable: [...unavailable, ...leading.map((source) => ({ source, outage: outageOf(cause) }))]
              })
            )
          )
        )
      })

      /** The host each source is asked at, for how long its pause still lasts. */
      const hostOf: Readonly<Record<PhotoSourceName, string>> = {
        wikipedia: "uk.wikipedia.org",
        wikimediaCommons: "commons.wikimedia.org",
        theMealDb: "www.themealdb.com",
        openverse: "api.openverse.org",
        pixabay: "pixabay.com"
      }

      /**
       * What the sources have by one name. Those that need no order among them are asked at once, and
       * then Pixabay, as `use` allows.
       */
      const askRound = Effect.fnUntraced(function* (
        round: Round,
        use: PhotoUse,
        silent: ReadonlyMap<PhotoSourceName, ServiceCause>
      ) {
        const { names, search, pixabayFor, fit } = round
        const others = Effect.all(
          [
            linked(names, search, silent),
            askedUnless(silent, "wikimediaCommons", Cache.get(commonsSearch, search)),
            round.openverse
              ? askedUnless(silent, "openverse", Cache.get(openverseSearch, search))
              : nothing<PhotoCandidate>()
          ],
          { concurrency: 3 }
        )
        const pixabayUnless = (effect: Effect.Effect<readonly PhotoCandidate[], AnswerFailed>) =>
          askedUnless(silent, "pixabay", effect)
        switch (use) {
          case "picker":
          case "words": {
            const [[links, wikimediaCommons, openverse], pixabay] = yield* Effect.all(
              [others, pixabayUnless(Cache.get(pixabaySearch, pixabayFor))],
              { concurrency: 2 }
            )
            return { links, wikimediaCommons, openverse, pixabay }
          }
          case "suggestion":
          case "retry": {
            const [links, wikimediaCommons, openverse] = yield* others
            const before = fit([...links.first, ...wikimediaCommons.found])
            const pixabay =
              before.length > 0
                ? yield* nothing<PhotoCandidate>()
                : yield* pixabayUnless(
                    use === "suggestion"
                      ? Cache.get(pixabaySearch, pixabayFor)
                      : pixabayPhotos(pixabayFor.text, "never")
                  )
            return { links, wikimediaCommons, openverse, pixabay }
          }
        }
      })

      /** One name's candidates, best first, those that show the dish, and who did not answer. */
      const lookUpRound = Effect.fnUntraced(function* (
        round: Round,
        use: PhotoUse,
        silent: ReadonlyMap<PhotoSourceName, ServiceCause>
      ) {
        const { links, wikimediaCommons, openverse, pixabay } = yield* askRound(round, use, silent)
        // Pixabay answers with whatever is near the words, so only what names the dish goes ahead.
        const ranked = round.rank(pixabay.found)
        const candidates = unique([
          ...links.first,
          ...wikimediaCommons.found,
          ...ranked.fitting,
          ...links.rest,
          ...openverse.found,
          ...ranked.others
        ])
        const unanswered = [links, wikimediaCommons, openverse, pixabay].flatMap(({ unavailable }) => unavailable)
        return { candidates, fitting: round.fit(candidates), unanswered }
      })

      /** The round of a plainer name, which is English and judged more strictly than the exact one. */
      const plainRound = (name: string): Round => ({
        names: [{ language: "en", text: name }],
        search: new SearchText(name),
        pixabayFor: new SearchText(searchWords(name)),
        openverse: Option.isSome(settings.openverse),
        fit: (candidates) => fittingPlainPhotos(name, candidates),
        rank: (candidates) => ({ fitting: fittingPlainPhotos(name, candidates).slice(0, perSource), others: [] })
      })

      const find = Effect.fn("PhotoSearch.find")(function* (dish: Dish, use: PhotoUse) {
        const names = searchNames(dish)
        // Most files and recipe collections are named in English.
        const search = new SearchText(dish.en ?? names[0].text)
        const pixabayFor = use === "words" ? search : new SearchText(searchWords(search.text))
        const exact: Round = {
          names,
          search,
          pixabayFor,
          openverse: true,
          fit: (candidates) => fittingPhotos(dish, candidates),
          rank: (candidates) => rankedPixabay(dish, candidates, perSource)
        }
        // A Member who looks for a photo chooses from what the exact name finds.
        const plainer = use === "suggestion" || use === "retry" ? (dish.plainer ?? []) : []
        let found = yield* lookUpRound(exact, use, new Map())
        const candidates = [...found.candidates]
        const unanswered = new Map(found.unanswered.map(({ outage, source }) => [source, outage]))
        for (const name of plainer) {
          if (found.fitting.length > 0) {
            break
          }
          found = yield* lookUpRound(plainRound(name), use, unanswered)
          candidates.push(...found.candidates)
          found.unanswered.forEach(({ outage, source }) => unanswered.set(source, outage))
        }
        yield* Effect.forEach(candidates, (candidate) => Cache.set(remembered, candidate.ref, Option.some(candidate)), {
          discard: true
        })
        const unavailable = PhotoSourceName.literals.filter((source) => unanswered.has(source))
        const retryAfter = yield* limits.waitFor(unavailable.map((source) => hostOf[source]))
        const englishOnly: readonly PhotoSourceName[] =
          Option.isSome(settings.pixabayKey) && Option.isNone(pixabaySearchParams(pixabayFor.text)) ? ["pixabay"] : []
        const outage = toTell([...unanswered.values()])
        return {
          candidates: unique(candidates),
          fitting: found.fitting,
          unavailable,
          ...(outage === undefined ? {} : { outage }),
          englishOnly,
          retryAfter
        }
      })

      /**
       * One image from `hosts` only, redirects included. A host that answered 429 is not asked again
       * before its time: the image counts as refused with 429 until then.
       */
      const fetchImage = (url: string, hosts: ReadonlySet<string>, maxBytes: number) => {
        const host = URL.parse(url)?.hostname ?? ""
        const exchange = limits.open(hosts).pipe(
          Effect.flatMap((open) =>
            fetcher.get(url, { ...imageFetchLimits(maxBytes), hosts: open, userAgent: settings.userAgent })
          ),
          Effect.tapError((error) =>
            error._tag === "FetchFailed" && error.status === 429
              ? limits.pause(error.host ?? host, error.retryAfter)
              : Effect.void
          )
        )
        return limits.send(host, exchange).pipe(
          Effect.catchTag("SourcePaused", () => Effect.fail(new FetchFailed({ reason: "status", status: 429 }))),
          Effect.map((fetched) => fetched.body)
        )
      }

      /** A photo read anew from Pixabay, once per photo for a while however often its address fails. */
      const renewed = yield* Cache.makeWith(
        (photoId: PixabayPhotoId) => bounded("pixabay", pixabayPhoto(photoId, "again")),
        {
          capacity: rememberedPhotos,
          timeToLive: (exit) => (Exit.isSuccess(exit) ? rememberedFor : Duration.zero)
        }
      )

      /**
       * One of a photo's files. Pixabay's addresses stop working after a while, also those in a kept
       * answer: such a photo is read from Pixabay again, and its new address tried once.
       */
      const fetchFile = (
        candidate: PhotoCandidate,
        file: "thumbnailUrl" | "imageUrl",
        hosts: ReadonlySet<string>,
        maxBytes: number
      ): Effect.Effect<Uint8Array, FetchError> => {
        const { ref } = candidate
        return fetchImage(candidate[file], hosts, maxBytes).pipe(
          Effect.catchTag("FetchFailed", (failure) =>
            ref._tag !== "Pixabay" || failure.status === undefined || !goneStatuses.has(failure.status)
              ? Effect.fail(failure)
              : Cache.get(renewed, ref.photoId).pipe(
                  // A source that does not answer leaves the image's own failure.
                  Effect.catchTag("SourceUnavailable", () => Effect.fail(failure)),
                  Effect.flatMap((fresh) =>
                    Option.isNone(fresh) || fresh.value[file] === candidate[file]
                      ? Effect.fail(failure)
                      : Cache.set(remembered, ref, fresh).pipe(
                          Effect.andThen(fetchImage(fresh.value[file], hosts, maxBytes))
                        )
                  )
                )
          )
        )
      }

      const preview = Effect.fn("PhotoSearch.preview")(
        function* (ref: PhotoRef, maxBytes: number) {
          const found = yield* Cache.get(remembered, ref)
          if (Option.isNone(found)) {
            return Option.none<Uint8Array>()
          }
          const fetched = fetchFile(found.value, "thumbnailUrl", hostsOf(ref).preview, maxBytes)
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
        fetchFile(candidate, "imageUrl", hostsOf(candidate.ref).download, maxBytes)
      )

      return PhotoSearch.of({ find, resolve, preview, download })
    })
  )
}
