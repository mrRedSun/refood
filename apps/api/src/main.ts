import { NodeHttpServer, NodeRuntime } from "@effect/platform-node"
import { Effect, Layer } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { createServer } from "node:http"
import { AppRoutes, ServicesLive } from "./App.ts"
import { ApiSettings } from "./Settings.ts"

const NodeServer = Layer.unwrap(
  Effect.map(Effect.service(ApiSettings), (settings) =>
    NodeHttpServer.layer(createServer, { port: settings.port, host: settings.host })
  )
)

/** The start line the container smoke test waits for, logged once the server listens. */
const StartLine = Layer.effectDiscard(
  HttpServer.addressFormattedWith((address) => Effect.logInfo(`refood api started on ${address}`))
)

const Main = HttpRouter.serve(AppRoutes, { disableListenLog: true }).pipe(
  Layer.merge(StartLine),
  Layer.provide(NodeServer),
  Layer.provide(ServicesLive)
)

// runMain interrupts the server on SIGINT and SIGTERM: it stops accepting connections, lets open
// requests finish, and then closes the database pool.
NodeRuntime.runMain(Layer.launch(Main))
