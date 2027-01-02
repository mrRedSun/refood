import { NodeRuntime } from "@effect/platform-node"
import { Layer } from "effect"
import { ServerLive } from "./App.ts"
import { printFoodGaps } from "./foodGaps.ts"

// runMain interrupts the server on SIGINT and SIGTERM: it stops accepting connections, lets open
// requests finish, ends the running turns, and then closes the database pool.
// `node src/main.ts food-gaps` prints the maintainer's list of foods without reference figures.
if (process.argv[2] === "food-gaps") {
  NodeRuntime.runMain(printFoodGaps)
} else {
  NodeRuntime.runMain(Layer.launch(ServerLive))
}
