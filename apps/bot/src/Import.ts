import { type ImportSource, type ImportStage, type Locale, outageText, KnownFoods } from "@refood/domain"
import { ImportJob, type ImportUpdate, toRecipeContent } from "@refood/importer"
import { Context, Effect, FileSystem, Layer, Option, Semaphore, Stream } from "effect"
import { renderRecipeCard } from "./Card.ts"
import { conclude, logFailure, reply, whileTyping } from "./Delivery.ts"
import { messages } from "./Messages.ts"
import { type Actor, HouseholdWrites } from "./Ports.ts"
import type { Command, Incoming } from "./Router.ts"
import { escapeHtml } from "./Text.ts"
import { type MessageRef, TelegramApi, telegramAnnotations, telegramCause } from "./telegram/TelegramApi.ts"

export type ImportCommand = Extract<Command, { readonly _tag: "ImportLink" | "ImportPhoto" }>

/** The largest photo fetched, matching the importer's own limit. */
export const maxPhotoBytes = 10_000_000

const stagesOf = {
  Video: ["Validating", "ReadingSource", "Downloading", "SamplingFrames", "Extracting", "Grounding"],
  Page: ["Validating", "ReadingSource", "Extracting", "Grounding"],
  Photo: ["Validating", "ReadingSource", "Extracting", "Grounding"]
} as const

const progressLine = (kind: keyof typeof stagesOf, stage: ImportStage, locale: Locale): Option.Option<string> => {
  const text = messages[locale]
  const stages: readonly string[] = stagesOf[kind]
  switch (stage._tag) {
    case "Completed":
    case "NeedsInput":
    case "Failed":
      return Option.none()
    case "Validating":
    case "ReadingSource":
    case "Downloading":
    case "SamplingFrames":
    case "Extracting":
    case "Grounding":
      return Option.some(text.step(stages.indexOf(stage._tag) + 1, stages.length, text.stage[stage._tag]))
  }
}

/** Runs an import for a linked Member and keeps one status message up to date while it does. */
export class Imports extends Context.Service<
  Imports,
  { readonly run: (to: Incoming, actor: Actor, locale: Locale, command: ImportCommand) => Effect.Effect<void> }
>()("@refood/bot/Imports") {
  static readonly layerWith = (limits: { readonly concurrent: number }) =>
    Layer.effect(
      Imports,
      Effect.gen(function* () {
        const importer = yield* ImportJob
        const writes = yield* HouseholdWrites
        const files = yield* FileSystem.FileSystem
        const api = yield* TelegramApi
        const foods = yield* KnownFoods
        const permits = yield* Semaphore.make(limits.concurrent)
        const withApi = Effect.provideService(TelegramApi, api)

        /** The import itself, showing each stage, to its last update. */
        const follow = (
          source: ImportSource,
          kind: keyof typeof stagesOf,
          status: Option.Option<MessageRef>,
          locale: Locale
        ) =>
          importer.run(source).pipe(
            Stream.tap((update) =>
              update._tag === "Progress" && Option.isSome(status)
                ? Option.match(progressLine(kind, update.stage, locale), {
                    onNone: () => Effect.void,
                    onSome: (line) =>
                      api.editOnce(status.value, escapeHtml(line)).pipe(Effect.catch(logFailure("progress")))
                  })
                : Effect.void
            ),
            Stream.runLast
          )

        /** A photo is fetched into a directory of its own, removed with the job. */
        const followPhoto = (fileId: string, status: Option.Option<MessageRef>, locale: Locale) =>
          Effect.scoped(
            Effect.gen(function* () {
              const bytes = yield* api.download(fileId, maxPhotoBytes)
              const directory = yield* files.makeTempDirectoryScoped({ prefix: "refood-bot-photo-" })
              const path = `${directory}/photo`
              yield* files.writeFile(path, bytes, { mode: 0o600 })
              return yield* follow({ _tag: "Photo", path }, "Photo", status, locale)
            })
          ).pipe(
            Effect.catchTag("FileTooLarge", () =>
              Effect.succeed(Option.some<ImportUpdate>({ _tag: "Failed", reason: "tooLarge" }))
            )
          )

        const conclusion = Effect.fnUntraced(function* (
          actor: Actor,
          locale: Locale,
          last: Option.Option<ImportUpdate>
        ) {
          const text = messages[locale]
          const update = Option.getOrUndefined(last)
          if (update === undefined || update._tag === "Progress" || update._tag === "Failed") {
            const reason = update?._tag === "Failed" ? update.reason : "internal"
            const longest = update?._tag === "Failed" ? update.maxVideoSeconds : undefined
            const limit = longest === undefined ? [] : [text.videoLimit(Math.floor(longest / 60), longest % 60)]
            return { html: escapeHtml([text.importFailed[reason], ...limit].join(" ")), buttons: [] }
          }
          const content = toRecipeContent(update.draft)
          // Telegram stays as it is in v1, so it counts without the Household's corrections.
          const known = yield* foods.forLines(update.draft.ingredients, Option.none())
          if (Option.isNone(content)) {
            return { html: renderRecipeCard(update.draft, locale, text.notSavedServings, known), buttons: [] }
          }
          const checkpoint = yield* writes.saveRecipe(actor, content.value)
          return {
            html: renderRecipeCard(update.draft, locale, text.saved, known),
            buttons: [{ text: text.undo, data: `u:${checkpoint}` }]
          }
        })

        const run = (to: Incoming, actor: Actor, locale: Locale, command: ImportCommand) =>
          Effect.gen(function* () {
            const text = messages[locale]
            const kind = command._tag === "ImportPhoto" ? "Photo" : command.source
            const first = text.step(1, stagesOf[kind].length, text.stage.Validating)
            const status = yield* withApi(reply(to, escapeHtml(first)))
            const finish = (html: string, buttons: Parameters<typeof conclude>[3]) =>
              withApi(conclude(to, status, html, buttons, text.deliveryFailed))
            const job =
              command._tag === "ImportPhoto"
                ? followPhoto(command.fileId, status, locale)
                : follow({ _tag: command.source, url: command.url }, command.source, status, locale)
            yield* withApi(whileTyping(to, permits.withPermits(1)(job))).pipe(
              Effect.flatMap((last) => conclusion(actor, locale, last)),
              Effect.flatMap(({ buttons, html }) => finish(html, buttons)),
              // A broken import still ends its status line. A photo that cannot be fetched or stored is a
              // typed failure; of a defect only the fact is logged, since it can quote content.
              Effect.catch((error) => {
                // A photo that did not come from Telegram is Telegram's failure; anything else here is refood's.
                const telegram =
                  error._tag === "TelegramRateLimited" ||
                  error._tag === "TelegramRejected" ||
                  error._tag === "TelegramUnreachable"
                    ? error
                    : undefined
                const words =
                  telegram === undefined
                    ? text.importFailed.internal
                    : outageText("telegram", telegramCause(telegram), locale)
                return Effect.logWarning("An import failed").pipe(
                  Effect.annotateLogs({
                    errorTag: error._tag,
                    ...(telegram === undefined ? {} : telegramAnnotations(telegram))
                  }),
                  Effect.andThen(finish(escapeHtml(words), []))
                )
              }),
              Effect.catchDefect(() =>
                Effect.logError("An import died").pipe(
                  Effect.andThen(finish(escapeHtml(text.importFailed.internal), []))
                )
              ),
              // /reset and shutdown.
              Effect.onInterrupt(() =>
                finish(escapeHtml(text.cancelled), []).pipe(Effect.timeout("3 seconds"), Effect.ignore)
              )
            )
          })

        return Imports.of({ run })
      })
    )

  /** Two imports at once, which the video pipeline's working space is sized for. */
  static readonly layer = Imports.layerWith({ concurrent: 2 })
}
