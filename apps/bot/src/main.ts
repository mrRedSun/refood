import { NodeRuntime } from "@effect/platform-node"
import { main } from "./App.ts"

// runMain interrupts the program on SIGINT and SIGTERM, which closes every layer and its fibers.
NodeRuntime.runMain(main)
