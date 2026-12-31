import { Schema } from "effect"
import { parentPort, workerData } from "node:worker_threads"
import { makeCatalogueSearch, openCatalogueFile } from "./CatalogueFile.ts"
import { SearchRequest, WorkerData, type WorkerMessage } from "./CatalogueProtocol.ts"

// The worker thread that owns the read-only Food.com catalogue file. `node:sqlite` is synchronous,
// so a search blocks the thread it runs on; running it here keeps the app's own thread free, and
// lets the catalogue stop a search that overruns its timeout by terminating this thread.
//
// This is a thread's entry point, started by FoodComCatalogue.ts as a `.ts` file that Node runs
// with type stripping. It runs no Effect: it answers each message synchronously, in order.

const isSearchRequest = Schema.is(SearchRequest)

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : "unknown failure")

const main = (): void => {
  const port = parentPort
  if (port === null) throw new Error("FoodComCatalogueWorker runs only as a worker thread")
  const send = (message: WorkerMessage) => {
    port.postMessage(message)
  }
  const data: unknown = workerData
  if (!Schema.is(WorkerData)(data)) {
    send({ _tag: "Unusable", reason: "the worker was started without a catalogue path" })
    return
  }
  let search: ReturnType<typeof makeCatalogueSearch>
  try {
    search = makeCatalogueSearch(openCatalogueFile(data.path))
  } catch (error) {
    send({ _tag: "Unusable", reason: reasonOf(error) })
    return
  }
  port.on("message", (message: unknown) => {
    // Only the catalogue posts here, so a message that does not parse is a bug there. It is
    // dropped, and that search runs into its timeout.
    if (!isSearchRequest(message)) return
    try {
      send({ _tag: "Rows", id: message.id, rows: search(message.terms, message.limit) })
    } catch (error) {
      send({ _tag: "Failed", id: message.id, reason: reasonOf(error) })
    }
  })
  send({ _tag: "Ready" })
}

main()
