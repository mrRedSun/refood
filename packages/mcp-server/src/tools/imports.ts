import { ImportJobId, ImportSource } from "@refood/domain"
import { ImportUpdate } from "@refood/importer"
import { Effect, Schema } from "effect"
import { ImportJobs } from "../ImportJobs.ts"
import { defineTool, encoded, trusted, untrusted } from "../Tool.ts"

const videoHosts = /(^|\.)(youtube\.com|youtu\.be|instagram\.com)$/u

/** A link to a video platform is a video import; anything else is read as a page. */
export const sourceOfUrl = (url: string): ImportSource =>
  URL.canParse(url) && videoHosts.test(new URL(url).hostname)
    ? ImportSource.cases.Video.make({ url })
    : ImportSource.cases.Page.make({ url })

export const importTools = Effect.gen(function* () {
  const jobs = yield* ImportJobs

  return [
    defineTool({
      name: "import_recipe_from_url",
      description: "Starts importing a recipe from a web page or video link. Returns a job id at once.",
      input: Schema.Struct({ url: Schema.NonEmptyString.check(Schema.isMaxLength(2048)) }),
      scopes: ["import"],
      readOnly: false,
      // Imported text could ask for a URL that carries Household data, which the server would fetch.
      risk: "egress",
      run: ({ url }, { householdId }) =>
        jobs.start(householdId, sourceOfUrl(url)).pipe(Effect.map((jobId) => trusted({ jobId })))
    }),
    defineTool({
      name: "import_recipe_from_text",
      description: "Starts importing a recipe from pasted text. Returns a job id at once.",
      input: Schema.Struct({ text: Schema.NonEmptyString.check(Schema.isMaxLength(50_000)) }),
      scopes: ["import"],
      readOnly: false,
      run: ({ text }, { householdId }) =>
        jobs.start(householdId, ImportSource.cases.Text.make({ text })).pipe(Effect.map((jobId) => trusted({ jobId })))
    }),
    defineTool({
      name: "get_import_job",
      description: "The latest progress of an import job. A finished one carries the draft to save.",
      input: Schema.Struct({ jobId: ImportJobId }),
      scopes: ["import"],
      readOnly: true,
      run: ({ jobId }, { householdId }) =>
        jobs.status(householdId, jobId).pipe(
          Effect.flatMap((update) => encoded(ImportUpdate, update)),
          Effect.map(untrusted)
        )
    })
  ]
})
