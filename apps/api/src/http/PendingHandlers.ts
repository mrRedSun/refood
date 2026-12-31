import { RefoodApi } from "@refood/domain"
import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"

// Placeholders for groups whose contract is settled and whose handlers land next on this branch.

const pending = () => Effect.die(new Error("Not served yet"))

export const ChatHandlers = HttpApiBuilder.group(RefoodApi, "chat", (handlers) =>
  handlers
    .handle("threads", pending)
    .handle("createThread", pending)
    .handle("messages", pending)
    .handle("share", pending)
    .handle("turn", pending)
    .handle("apply", pending)
    .handle("chef", pending)
)

export const ImportHandlers = HttpApiBuilder.group(RefoodApi, "imports", (handlers) =>
  handlers
    .handle("start", pending)
    .handle("startPhoto", pending)
    .handle("get", pending)
    .handle("events", pending)
    .handle("supplyServings", pending)
    .handle("cancel", pending)
)

export const SilpoHandlers = HttpApiBuilder.group(RefoodApi, "silpo", (handlers) =>
  handlers
    .handle("status", pending)
    .handle("connect", pending)
    .handle("setShared", pending)
    .handle("disconnect", pending)
)
