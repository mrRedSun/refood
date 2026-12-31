import { Button, ListGroup, RotateCcw, Skeleton } from "@refood/ui"
import type { Effect } from "effect"
import { useState, type ReactNode } from "react"
import type { AppServices } from "../../api/Run.tsx"
import type { RemoteHandle } from "../../api/useRemote.ts"
import { useCall } from "../../api/useCall.ts"
import { useI18n } from "../../i18n/I18n.tsx"

/** A list from the api in each of its states. */
export const RemoteList = <A, E>({
  remote,
  heading,
  empty,
  row
}: {
  readonly remote: RemoteHandle<readonly A[], E>
  readonly heading: string
  readonly empty: string
  readonly row: (item: A) => ReactNode
}) => {
  const { t } = useI18n()
  const body = () => {
    switch (remote.state._tag) {
      case "Loading":
        return (
          <div role="status" aria-label={t.loading} className="px-4 py-3">
            <Skeleton className="h-8 w-full rounded-md" />
          </div>
        )
      case "Failed":
        return (
          <div role="alert" className="flex flex-col items-center gap-2 px-4 py-3">
            <p className="text-callout text-danger">{t.connections.loadFailed}</p>
            <Button variant="secondary" icon={RotateCcw} onClick={remote.reload}>
              {t.tryAgain}
            </Button>
          </div>
        )
      case "Ready":
        return remote.state.value.length === 0 ? (
          <p className="px-4 py-3 text-callout text-text-muted">{empty}</p>
        ) : (
          remote.state.value.map(row)
        )
    }
  }
  return <ListGroup heading={heading}>{body()}</ListGroup>
}

/** One write at a time, from a button: whether it is on its way, and whether it failed. */
export const useAction = () => {
  const call = useCall()
  const [status, setStatus] = useState<"idle" | "working" | "failed">("idle")

  const act = <A, E>(effect: Effect.Effect<A, E, AppServices>, done: (value: A) => void) => {
    if (status === "working") return
    setStatus("working")
    void call(effect).then((outcome) => {
      if (outcome._tag === "Interrupted") return
      setStatus(outcome._tag === "Ok" ? "idle" : "failed")
      if (outcome._tag === "Ok") done(outcome.value)
    })
  }

  return { working: status === "working", failed: status === "failed", act }
}

export const ActionFailed = ({ failed }: { readonly failed: boolean }) => {
  const { t } = useI18n()
  return failed ? (
    <p role="alert" className="px-4 text-footnote text-danger">
      {t.connections.actionFailed}
    </p>
  ) : null
}
