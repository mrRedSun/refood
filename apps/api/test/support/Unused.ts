import { AgentRuntime, AskChef, PantryTeller, RunningTurns, TurnLimiter } from "@refood/agent"
import { ChatThreadRepository, PantryPhotoStore, SuggestionStore, WeekDraftStore } from "@refood/db"
import { ChatPhotoFiles, HouseholdContextSource, RecipeTranslator, TranslationUnavailable } from "@refood/domain"
import { CatalogueOff, ImportJobs, McpTools, RecipePhotos } from "@refood/mcp-server"
import { Effect, Layer, Option, Stream } from "effect"

const unused = () => Effect.die(new Error("This feature is not part of this test"))
const unusedStream = () => Stream.die(new Error("This feature is not part of this test"))

/** Chat that is never reached; `chat.test.ts` runs it against Postgres. */
export const UnusedChat = Layer.mergeAll(
  Layer.succeed(ChatThreadRepository, {
    list: unused,
    createNew: unused,
    get: unused,
    messages: unused,
    holdsMessage: unused,
    setShared: unused,
    forConversation: unused,
    resetConversation: unused,
    remove: unused
  }),
  Layer.succeed(SuggestionStore, { save: unused, attachPhotos: unused }),
  Layer.succeed(PantryPhotoStore, { apply: unused }),
  Layer.succeed(WeekDraftStore, { apply: unused }),
  Layer.succeed(HouseholdContextSource, { load: unused }),
  Layer.succeed(AgentRuntime, { run: unusedStream, apply: unusedStream }),
  Layer.succeed(AskChef, { ask: unusedStream }),
  TurnLimiter.layer,
  RunningTurns.layer,
  Layer.succeed(PantryTeller, { tell: unused })
)

/** Imports that are never reached. */
export const UnusedImports = Layer.succeed(ImportJobs, {
  start: unused,
  startPhoto: unused,
  status: unused,
  updates: unusedStream,
  supplyServings: unused,
  cancel: unused
})

/** Stand-in translator for tests that do not exercise translation. */
export const UnavailableTranslator = Layer.succeed(RecipeTranslator, {
  version: "none",
  translate: () => Effect.fail(new TranslationUnavailable({ cause: "not configured" }))
})

/** Stand-in for the photo tools, which these tests do not call. */
const UnusedRecipePhotos = Layer.succeed(RecipePhotos, { search: unused, keep: unused })

const NoChatPhotos = Layer.succeed(ChatPhotoFiles, { read: () => Effect.succeed(Option.none()) })

/** The tool surface over what else the test provides, without a catalogue, a translator or photos. */
export const TestTools = McpTools.layer.pipe(
  Layer.provideMerge(Layer.mergeAll(CatalogueOff, UnavailableTranslator, UnusedRecipePhotos, NoChatPhotos))
)
