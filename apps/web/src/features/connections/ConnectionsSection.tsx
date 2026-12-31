import { ListGroup, ListRow, Plug, Send, Sheet } from "@refood/ui"
import { useEffect, useState } from "react"
import type { Remote } from "../../api/remote.ts"
import { useRemote } from "../../api/useRemote.ts"
import { calls } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { McpPanel } from "./McpPanel.tsx"
import { telegramName } from "./model.ts"
import { TelegramPanel } from "./TelegramPanel.tsx"

/** The line under a row, in each state of what it counts. */
const useLine = <A, E>(state: Remote<readonly A[], E>, ready: (items: readonly A[]) => string): string => {
  const { t } = useI18n()
  switch (state._tag) {
    case "Loading":
      return t.loading
    case "Failed":
      return t.connections.loadFailed
    case "Ready":
      return ready(state.value)
  }
}

/** What is connected to the Member's account. Each row opens a sheet where it can be changed. */
export const ConnectionsSection = () => {
  const { t } = useI18n()
  const [open, setOpen] = useState<"none" | "telegram" | "mcp">("none")
  const telegram = useRemote(calls.telegramAccounts)
  const clients = useRemote(calls.mcpClients)
  const tokens = useRemote(calls.personalTokens)

  // Linking and connecting both finish somewhere else, so look again when the Member comes back.
  const { reload: reloadTelegram } = telegram
  const { reload: reloadClients } = clients
  useEffect(() => {
    const look = () => {
      if (document.visibilityState !== "visible") return
      reloadTelegram()
      reloadClients()
    }
    document.addEventListener("visibilitychange", look)
    return () => {
      document.removeEventListener("visibilitychange", look)
    }
  }, [reloadTelegram, reloadClients])

  const telegramLine = useLine(telegram.state, (accounts) => {
    const [first, ...rest] = accounts
    if (first === undefined) return t.profile.telegramNotLinked
    return rest.length === 0 ? t.connections.linked(telegramName(first)) : t.connections.linked(String(accounts.length))
  })
  const clientsLine = useLine(clients.state, (items) => {
    const total = items.length + (tokens.state._tag === "Ready" ? tokens.state.value.length : 0)
    return total === 0 ? t.profile.mcpClientsNone : t.connections.connected(total)
  })

  const close = () => {
    setOpen("none")
  }

  return (
    <>
      <ListGroup heading={t.profile.connections}>
        <ListRow
          icon={Send}
          title={t.profile.telegram}
          description={telegramLine}
          onPress={() => {
            setOpen("telegram")
          }}
        />
        <ListRow
          icon={Plug}
          title={t.profile.mcpClients}
          description={clientsLine}
          onPress={() => {
            setOpen("mcp")
          }}
        />
      </ListGroup>
      <Sheet open={open === "telegram"} onClose={close} title={t.profile.telegram} closeLabel={t.close}>
        <TelegramPanel accounts={telegram} />
      </Sheet>
      <Sheet open={open === "mcp"} onClose={close} title={t.profile.mcpClients} closeLabel={t.close}>
        <McpPanel clients={clients} tokens={tokens} />
      </Sheet>
    </>
  )
}
