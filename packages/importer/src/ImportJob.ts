import {
  causeOfStatus,
  type ImportFailure,
  type ImportOutage,
  importOutages,
  type ImportSource,
  ImportStage,
  modelOutcomeOf,
  outageAnnotations,
  RecipeCatalogue,
  linkStepReferences,
  usesFromMentions
} from "@refood/domain"
import { Clock, Context, Data, type Duration, Effect, FileSystem, Layer, Option, Queue, Stream } from "effect"
import { LanguageModel } from "effect/ai"
import type { AiError } from "effect/ai"
import { type ImportDraft, ImportUpdate } from "./Draft.ts"
import {
  type ExtractedDraft,
  Extraction,
  extractionPrompt,
  fromExtraction,
  fromVideoExtraction,
  localeOfText,
  type Material,
  VideoExtraction,
  type VideoMaterial
} from "./Extraction.ts"
import { type FetchError, GuardedFetch } from "./GuardedFetch.ts"
import { gapsOf, ground, maxMatches } from "./Grounding.ts"
import { declaredCharset, mainText } from "./Html.ts"
import { findPageRecipe, isComplete, type PageRecipe } from "./JsonLd.ts"
import { checkUrl } from "./Url.ts"
import { VideoCollector, type VideoEvidence } from "./VideoCollector.ts"
import { canonicalUrl, parseVideoUrl } from "./VideoSource.ts"

/** Limits on one ImportJob's work. Every external call has one. */
export interface ImportLimits {
  readonly pageTimeout: Duration.Input
  readonly pageBytes: number
  readonly photoBytes: number
  readonly modelTimeout: Duration.Input
  readonly videoModelTimeout: Duration.Input
  readonly catalogueTimeout: Duration.Input
}

export const defaultImportLimits: ImportLimits = {
  pageTimeout: "15 seconds",
  pageBytes: 3_000_000,
  photoBytes: 10_000_000,
  modelTimeout: "90 seconds",
  videoModelTimeout: "4 minutes",
  catalogueTimeout: "5 seconds"
}

/** Media types a page may be served as. */
export const pageContentTypes = ["text/html", "application/xhtml+xml"]

/** An import stopped for a reason the Member is shown. Stays in memory. */
class ImportStopped extends Data.TaggedError("ImportStopped")<{
  readonly reason: ImportFailure
  readonly maxVideoSeconds?: number
}> {}

const stop = (reason: ImportFailure) => new ImportStopped({ reason })

/** Logs one failed outside request, once, and stops the job with it. */
const outside = (failure: ImportOutage, status?: number) => {
  const { cause, service } = importOutages[failure]
  return Effect.logWarning("import source failed").pipe(
    Effect.annotateLogs(outageAnnotations(service, cause, status)),
    Effect.andThen(Effect.fail(stop(failure)))
  )
}

/** A website that answers with an error status: gone, having trouble, asking to slow down, or turning refood away. */
const statusFailure = (status: number) => {
  if (status === 404 || status === 410) {
    return Effect.fail(stop("sourceUnavailable"))
  }
  switch (causeOfStatus(status)._tag) {
    case "Busy":
      return outside("siteBusy", status)
    case "Silent":
      return outside("siteSilent", status)
    case "Broken":
      return outside("siteBroken", status)
    case "Refused":
    case "Unclear":
    case "Blocked":
    case "Internal":
    case "NeedsMember":
      return outside("siteBlocked", status)
  }
}

const pageFailure = (error: FetchError): Effect.Effect<never, ImportStopped> => {
  switch (error._tag) {
    case "FetchRefused":
      return Effect.fail(stop("unsupportedSource"))
    case "FetchTooLarge":
      return Effect.fail(stop("tooLarge"))
    case "FetchTimedOut":
      return outside("siteSilent")
    case "FetchFailed":
      switch (error.reason) {
        // A name that does not resolve is a link that leads nowhere.
        case "dns":
          return Effect.fail(stop("sourceUnavailable"))
        case "network":
          return outside("siteSilent")
        case "status":
          return error.status === undefined ? outside("siteBroken") : statusFailure(error.status)
      }
  }
}

const modelFailure = (error: AiError.AiError): Effect.Effect<never, ImportStopped> => {
  const outcome = modelOutcomeOf(error.reason)
  switch (outcome) {
    case "quotaExhausted":
      return Effect.logWarning("import source failed").pipe(
        Effect.annotateLogs({ service: "model", cause: outcome }),
        Effect.andThen(Effect.fail(stop(outcome)))
      )
    // The provider's rules kept the model from reading this one.
    case "replyIncomplete":
      return Effect.fail(stop("modelUnavailable"))
    case "modelSilent":
    case "modelBroken":
    case "modelBusy":
    case "modelRefused":
      return outside(outcome)
  }
}

/** Decodes a page in the charset its header or `<meta>` names, else UTF-8. */
const decodePage = (body: Uint8Array, charset: string | undefined): string => {
  const label = charset ?? declaredCharset(new TextDecoder("latin1").decode(body.subarray(0, 2048))) ?? "utf-8"
  try {
    return new TextDecoder(label).decode(body)
  } catch {
    return new TextDecoder("utf-8").decode(body)
  }
}

/** The media type of a photo from its first bytes: JPEG, PNG or WebP. */
export const photoMediaType = (bytes: Uint8Array): Option.Option<string> => {
  const starts = (...prefix: readonly number[]) => prefix.every((byte, index) => bytes[index] === byte)
  if (starts(0xff, 0xd8, 0xff)) {
    return Option.some("image/jpeg")
  }
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) {
    return Option.some("image/png")
  }
  const webp = [0x57, 0x45, 0x42, 0x50].every((byte, index) => bytes[8 + index] === byte)
  return starts(0x52, 0x49, 0x46, 0x46) && webp ? Option.some("image/webp") : Option.none()
}

/** Whether the provider turned the request itself down, as one that takes no video does. */
const refusedRequest = (error: AiError.AiError): boolean =>
  error.reason._tag === "InvalidRequestError" || error.reason._tag === "InvalidUserInputError"

const videoMaterial = (evidence: VideoEvidence, media: VideoMaterial["media"]): VideoMaterial => ({
  _tag: "Video",
  title: evidence.title,
  description: evidence.description,
  captions: evidence.captions,
  transcripts: evidence.transcripts,
  comments: evidence.comments,
  durationSeconds: evidence.durationSeconds,
  frames: evidence.frames,
  frameIntervalSeconds: evidence.frameIntervalSeconds,
  media
})

const fallbackTitle = { en: "Imported recipe", uk: "Імпортований рецепт" } as const

/** A draft from the page's JSON-LD, with any gaps the model's reading of the page filled. */
const merge = (
  page: Option.Option<PageRecipe>,
  extracted: Option.Option<ExtractedDraft>,
  sourceUrl: Option.Option<string>
) => {
  const stated = Option.getOrUndefined(page)
  const read = Option.getOrUndefined(extracted)
  const ingredients =
    stated !== undefined && stated.ingredients.length > 0 ? stated.ingredients : (read?.ingredients ?? [])
  const steps = stated !== undefined && stated.steps.length > 0 ? stated.steps : (read?.steps ?? [])
  const titleText = Option.orElse(stated?.title ?? Option.none(), () => read?.title ?? Option.none())
  const sample = [Option.getOrElse(titleText, () => ""), ...ingredients.map((ingredient) => ingredient.name)].join(" ")
  const locale = Option.getOrElse(stated?.locale ?? Option.none(), () => read?.locale ?? localeOfText(sample))
  const draft: ImportDraft = {
    title: Option.getOrElse(titleText, () => fallbackTitle[locale]),
    locale,
    servings: Option.orElse(stated?.servings ?? Option.none(), () => read?.servings ?? Option.none()),
    // The ingredients a step's sentence marks become its uses; any other mark reads as its words.
    ...linkStepReferences(usesFromMentions({ ingredients, steps }), "equal"),
    sourceUrl,
    grounding: [],
    ...read?.details,
    ...stated?.details
  }
  const search = Option.orElse(read?.englishSearch ?? Option.none(), () =>
    locale === "en" ? titleText : Option.none<string>()
  )
  return { draft, search }
}

const progress = (stage: ImportStage) => ImportUpdate.cases.Progress.make({ stage })

const unsupported: Effect.Effect<never, ImportStopped> = Effect.fail(stop("unsupportedSource"))

/** A source refused before anything is read: a URL that breaks the page or video URL rules. */
const validate = (source: ImportSource): Effect.Effect<void, ImportStopped> =>
  (source._tag === "Page" && checkUrl(source.url)._tag === "Refused") ||
  (source._tag === "Video" && Option.isNone(parseVideoUrl(source.url)))
    ? unsupported
    : Effect.void

/** Page text worth sending to the model. */
const readable = (text: string): Effect.Effect<string, ImportStopped> =>
  text === "" ? Effect.fail(stop("noRecipeFound")) : Effect.succeed(text)

/** The last element of a job's stream. */
type Terminal = Exclude<ImportUpdate, { readonly _tag: "Progress" }>

/** Counts for the log line, which carries no content. */
const countsOf = (last: Terminal) =>
  last._tag === "Failed"
    ? { ingredients: 0, steps: 0, grounded: 0 }
    : {
        ingredients: last.draft.ingredients.length,
        steps: last.draft.steps.length,
        grounded: last.draft.grounding.length
      }

/** The last update: a draft with neither ingredients nor steps is no recipe, and one without servings asks for them. */
const finish = (draft: ImportDraft): Effect.Effect<Terminal, ImportStopped> => {
  if (draft.ingredients.length === 0 && draft.steps.length === 0) {
    return Effect.fail(stop("noRecipeFound"))
  }
  return Effect.succeed(
    Option.isNone(draft.servings)
      ? ImportUpdate.cases.NeedsInput.make({ ask: "enterServings", draft })
      : ImportUpdate.cases.Completed.make({ draft })
  )
}

/**
 * Runs one ImportJob for a page, pasted text, a photo or a public YouTube or Instagram video.
 */
export class ImportJob extends Context.Service<
  ImportJob,
  {
    /**
     * The job's progress: `Progress` for each stage reached, then exactly one of `Completed`,
     * `NeedsInput` or `Failed`. Closing the stream interrupts the job and releases what it holds.
     */
    readonly run: (source: ImportSource) => Stream.Stream<ImportUpdate>
  }
>()("@refood/importer/ImportJob") {
  static readonly layerWith = (limits: ImportLimits) =>
    Layer.effect(
      ImportJob,
      Effect.gen(function* () {
        const fetch = yield* GuardedFetch
        const model = yield* LanguageModel.LanguageModel
        const catalogue = yield* RecipeCatalogue
        const files = yield* FileSystem.FileSystem
        const videos = yield* VideoCollector

        /** One model call without tools, bounded in time, whose output must be a recipe. */
        const bounded = <A extends { readonly found: boolean }, R>(
          call: Effect.Effect<{ readonly value: A }, AiError.AiError, R>,
          timeout: Duration.Input
        ) =>
          call.pipe(
            Effect.catch(modelFailure),
            Effect.timeoutOrElse({ duration: timeout, orElse: () => outside("modelSilent") }),
            Effect.flatMap((response) =>
              response.value.found ? Effect.succeed(response.value) : Effect.fail(stop("noRecipeFound"))
            )
          )

        const extract = (material: Material) =>
          bounded(
            model.generateObject({
              prompt: extractionPrompt(material),
              schema: Extraction,
              objectName: "recipe",
              toolChoice: "none"
            }),
            limits.modelTimeout
          ).pipe(Effect.map((extraction) => fromExtraction(extraction, material)))

        const askAboutVideo = (material: VideoMaterial) =>
          model.generateObject({
            prompt: extractionPrompt(material),
            schema: VideoExtraction,
            objectName: "recipe",
            toolChoice: "none"
          })

        /** Sends the video itself when it was collected, and its frames when the provider refuses it. */
        const extractVideo = (evidence: VideoEvidence) => {
          const frames = videoMaterial(evidence, { _tag: "Frames" })
          const fromFrames = askAboutVideo(frames).pipe(Effect.map((response) => ({ response, material: frames })))
          const call = Option.match(evidence.video, {
            onNone: () => fromFrames,
            onSome: (data) => {
              const whole = videoMaterial(evidence, { _tag: "Mp4", data })
              return askAboutVideo(whole).pipe(
                Effect.map((response) => ({ response, material: whole })),
                Effect.catchIf(refusedRequest, () => fromFrames)
              )
            }
          })
          return bounded(
            call.pipe(Effect.map(({ response, material }) => ({ value: { ...response.value, material } }))),
            limits.videoModelTimeout
          ).pipe(Effect.map((value) => fromVideoExtraction(value, value.material)))
        }

        const readPage = (url: string) =>
          fetch
            .get(url, { timeout: limits.pageTimeout, maxBytes: limits.pageBytes, contentTypes: pageContentTypes })
            .pipe(
              Effect.catch(pageFailure),
              Effect.map((fetched) => ({ html: decodePage(fetched.body, fetched.charset), url: fetched.url.href }))
            )

        const readPhoto = (path: string) =>
          files.readFile(path).pipe(
            // The upload is a file refood wrote itself.
            Effect.mapError(() => stop("internal")),
            Effect.flatMap((bytes) =>
              bytes.length > limits.photoBytes
                ? Effect.fail(stop("tooLarge"))
                : Option.match(photoMediaType(bytes), {
                    onNone: () => Effect.fail(stop("unsupportedSource")),
                    onSome: (mediaType) => Effect.succeed({ _tag: "Photo", data: bytes, mediaType } as const)
                  })
            )
          )

        const fromPage = Effect.fnUntraced(function* (
          url: string,
          emit: (update: ImportUpdate) => Effect.Effect<void>
        ) {
          yield* emit(progress(ImportStage.cases.ReadingSource.make({})))
          const fetched = yield* readPage(url)
          yield* emit(progress(ImportStage.cases.Extracting.make({})))
          const page = findPageRecipe(fetched.html)
          if (Option.isSome(page) && isComplete(page.value)) {
            return merge(page, Option.none(), Option.some(fetched.url))
          }
          const text = yield* readable(mainText(fetched.html))
          const extracted = yield* extract({ _tag: "Text", origin: "page", text })
          return merge(page, Option.some(extracted), Option.some(fetched.url))
        })

        const fromText = Effect.fnUntraced(function* (
          text: string,
          emit: (update: ImportUpdate) => Effect.Effect<void>
        ) {
          yield* emit(progress(ImportStage.cases.ReadingSource.make({})))
          yield* emit(progress(ImportStage.cases.Extracting.make({})))
          const extracted = yield* extract({ _tag: "Text", origin: "pasted", text })
          return merge(Option.none(), Option.some(extracted), Option.none())
        })

        const fromPhoto = Effect.fnUntraced(function* (
          path: string,
          emit: (update: ImportUpdate) => Effect.Effect<void>
        ) {
          yield* emit(progress(ImportStage.cases.ReadingSource.make({})))
          const photo = yield* readPhoto(path)
          yield* emit(progress(ImportStage.cases.Extracting.make({})))
          const extracted = yield* extract(photo)
          return merge(Option.none(), Option.some(extracted), Option.none())
        })

        const fromVideo = Effect.fnUntraced(function* (
          url: string,
          emit: (update: ImportUpdate) => Effect.Effect<void>
        ) {
          const source = yield* Option.match(parseVideoUrl(url), {
            onNone: () => unsupported,
            onSome: (parsed) => Effect.succeed(parsed)
          })
          yield* emit(progress(ImportStage.cases.ReadingSource.make({})))
          const evidence = yield* videos
            .collect(source, (step) => emit(progress(ImportStage.cases[step].make({}))))
            .pipe(
              Effect.mapError(
                ({ reason, maxVideoSeconds }) =>
                  new ImportStopped({ reason, ...(maxVideoSeconds === undefined ? {} : { maxVideoSeconds }) })
              )
            )
          yield* emit(progress(ImportStage.cases.Extracting.make({})))
          const extracted = yield* extractVideo(evidence)
          return merge(Option.none(), Option.some(extracted), Option.some(canonicalUrl(source)))
        })

        /** Reads the source and extracts a draft from it, the model reading only what JSON-LD lacks. */
        const draftFrom = (source: ImportSource, emit: (update: ImportUpdate) => Effect.Effect<void>) => {
          switch (source._tag) {
            case "Video":
              return fromVideo(source.url, emit)
            case "Page":
              return fromPage(source.url, emit)
            case "Text":
              return fromText(source.text, emit)
            case "Photo":
              return fromPhoto(source.path, emit)
          }
        }

        /** Fills gaps from the catalogue. Optional: when the catalogue fails, the draft goes on as it is. */
        const grounded = (draft: ImportDraft, search: Option.Option<string>) => {
          if (gapsOf(draft).length === 0 || draft.locale !== "en" || Option.isNone(search)) {
            return Effect.succeed(draft)
          }
          return catalogue.search(search.value, maxMatches).pipe(
            Effect.timeoutOrElse({
              duration: limits.catalogueTimeout,
              orElse: () => Effect.fail({ _tag: "CatalogueTimedOut" } as const)
            }),
            Effect.map((matches) => ground(draft, matches.slice(0, maxMatches))),
            Effect.catch((error) =>
              Effect.logWarning("import grounding skipped").pipe(
                Effect.annotateLogs({ errorTag: error._tag }),
                Effect.as(draft)
              )
            )
          )
        }

        const pipeline = Effect.fnUntraced(function* (
          source: ImportSource,
          emit: (update: ImportUpdate) => Effect.Effect<void>
        ) {
          yield* emit(progress(ImportStage.cases.Validating.make({})))
          yield* validate(source)
          const { draft, search } = yield* draftFrom(source, emit)
          yield* emit(progress(ImportStage.cases.Grounding.make({})))
          return yield* finish(yield* grounded(draft, search))
        })

        const run = (source: ImportSource): Stream.Stream<ImportUpdate> =>
          Stream.callback<ImportUpdate>((queue) =>
            Effect.gen(function* () {
              const started = yield* Clock.currentTimeMillis
              const emit = (update: ImportUpdate) => Effect.asVoid(Queue.offer(queue, update))
              const last: Terminal = yield* pipeline(source, emit).pipe(
                Effect.catchTag("ImportStopped", (stopped) =>
                  Effect.succeed(
                    ImportUpdate.cases.Failed.make({
                      reason: stopped.reason,
                      ...(stopped.maxVideoSeconds === undefined ? {} : { maxVideoSeconds: stopped.maxVideoSeconds })
                    })
                  )
                )
              )
              yield* emit(last)
              const finished = yield* Clock.currentTimeMillis
              // The event only: no URL, text, prompt or model output (refood-boundaries, Logs).
              yield* Effect.logInfo("import finished").pipe(
                Effect.annotateLogs({
                  source: source._tag,
                  outcome: last._tag,
                  reason: last._tag === "Failed" ? last.reason : "none",
                  ...countsOf(last),
                  durationMs: finished - started
                })
              )
              yield* Queue.end(queue)
            })
          )

        return ImportJob.of({ run })
      })
    )

  /** Needs `GuardedFetch`, `LanguageModel`, `RecipeCatalogue`, `VideoCollector` and `FileSystem`. */
  static readonly layer = ImportJob.layerWith(defaultImportLimits)
}
