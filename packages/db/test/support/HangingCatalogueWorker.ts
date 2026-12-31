import { Schema } from "effect"
import { parentPort } from "node:worker_threads"
import { SearchRequest, type WorkerMessage } from "../../src/CatalogueProtocol.ts"

// A stand-in for FoodComCatalogueWorker.ts that spins forever on the search "hang", the way a
// synchronous SQLite query that never ends would, and answers any other search with one recipe.

const port = parentPort
if (port === null) throw new Error("HangingCatalogueWorker runs only as a worker thread")
const send = (message: WorkerMessage) => {
  port.postMessage(message)
}
const isSearchRequest = Schema.is(SearchRequest)

port.on("message", (message: unknown) => {
  if (!isSearchRequest(message)) return
  if (message.terms === "hang") {
    for (;;) {
      // Spins until the catalogue terminates this thread.
    }
  }
  send({
    _tag: "Rows",
    id: message.id,
    rows: [{ id: 1, title: "Spare Soup", ingredients: '["water"]', steps: "[]", url: "https://recipes.example.com/1" }]
  })
})
send({ _tag: "Ready" })
