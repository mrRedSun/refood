import { ChatPhotoFiles, ChatPhotoId, ChatPhotoNotFound, ImportJobId, ImportSource, ToolCard } from "@refood/domain"
import { Effect, Schema } from "effect"
import { type AfterImport, ImportJobs, ImportStatus } from "../ImportJobs.ts"
import { stepReferences } from "./recipes.ts"
import { defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const videoHosts = /(^|\.)(youtube\.com|youtu\.be|instagram\.com)$/u

/** A link to a video platform is a video import; anything else is read as a page. */
export const sourceOfUrl = (url: string): ImportSource =>
  URL.canParse(url) && videoHosts.test(new URL(url).hostname)
    ? ImportSource.cases.Video.make({ url })
    : ImportSource.cases.Page.make({ url })

export const importFromPhotoToolName = "import_recipe_from_photo"

/** What the chat agent reads with a job that saves itself. */
const savesItself =
  "The Recipe is saved by itself when the job completes: do not save it again. A job that needs servings waits for the Member's answer on the import screen."

const started = (jobId: ImportJobId, after: AfterImport) =>
  trusted(after === "saveRecipe" ? { jobId, note: savesItself } : { jobId }, ToolCard.cases.ImportJob.make({ jobId }))

export const importTools = Effect.gen(function* () {
  const jobs = yield* ImportJobs
  const photos = yield* ChatPhotoFiles

  return [
    defineTool({
      name: "import_recipe_from_url",
      description: "Starts importing a recipe from a web page or video link. Returns a job id at once.",
      input: Schema.Struct({ url: Schema.NonEmptyString.check(Schema.isMaxLength(2048)) }),
      scopes: ["import"],
      readOnly: false,
      proposable: true,
      // Imported text could ask for a URL that carries Household data, which the server would fetch.
      risk: "egress",
      run: ({ url }, { afterImport, householdId, memberId }) =>
        jobs
          .start({ householdId, memberId }, sourceOfUrl(url), afterImport)
          .pipe(Effect.map((jobId) => started(jobId, afterImport)))
    }),
    defineTool({
      name: "import_recipe_from_text",
      description: "Starts importing a recipe from pasted text. Returns a job id at once.",
      input: Schema.Struct({ text: Schema.NonEmptyString.check(Schema.isMaxLength(50_000)) }),
      scopes: ["import"],
      readOnly: false,
      run: ({ text }, { afterImport, householdId, memberId }) =>
        jobs
          .start({ householdId, memberId }, ImportSource.cases.Text.make({ text }), afterImport)
          .pipe(Effect.map((jobId) => started(jobId, afterImport)))
    }),
    defineTool({
      name: importFromPhotoToolName,
      description:
        "Starts importing the written recipe that one photo of this chat shows, by the photo's photoId. Returns a job id at once.",
      input: Schema.Struct({ photoId: ChatPhotoId }),
      scopes: ["import"],
      readOnly: false,
      // Photo ids are told to the chef alone.
      offeredTo: "chef",
      proposable: true,
      run: ({ photoId }, { afterImport, householdId, memberId }) =>
        photos.read({ householdId, memberId }, photoId).pipe(
          Effect.flatMap((photo) => Effect.fromOption(photo, () => new ChatPhotoNotFound())),
          Effect.flatMap((photo) => jobs.startPhoto({ householdId, memberId }, photo)),
          Effect.map((jobId) => started(jobId, afterImport))
        )
    }),
    defineTool({
      name: "get_import_job",
      description: `The latest progress of an import job. A finished one carries the draft, to save with create_recipe; one that needs servings also needs the Member's answer first. ${stepReferences}`,
      chatDescription:
        "The latest progress of an import job. One started in this chat saves its Recipe by itself when it completes and then carries its recipeId: never save it again. One that needs servings waits for the Member's answer on the import screen.",
      input: Schema.Struct({ jobId: ImportJobId }),
      scopes: ["import"],
      readOnly: true,
      run: ({ jobId }, { householdId }) =>
        jobs.status(householdId, jobId).pipe(
          Effect.flatMap((update) => encoded(ImportStatus, update)),
          Effect.map(untrusted)
        )
    })
  ]
})
