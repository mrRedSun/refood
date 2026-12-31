import { NodeRuntime } from "@effect/platform-node"
import { Layer } from "effect"
import { ServerLive } from "./App.ts"

// runMain interrupts the server on SIGINT and SIGTERM: it stops accepting connections, lets open
// requests finish, and then closes the database pool.
NodeRuntime.runMain(Layer.launch(ServerLive))
