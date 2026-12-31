import { mcpScopes, type ConnectedClient, type CreatedPersonalToken, type PersonalToken } from "@refood/domain"
import { Button, ListGroup, ListRow, Plus, SegmentedControl, TextField, Toggle } from "@refood/ui"
import { DateTime, Option } from "effect"
import { useState } from "react"
import type { RemoteHandle } from "../../api/useRemote.ts"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { CopyRow } from "./CopyRow.tsx"
import { emptyTokenForm, lifetimes, newToken, withScope, type TokenForm } from "./model.ts"
import { ActionFailed, RemoteList, useAction } from "./parts.tsx"

type View =
  | { readonly _tag: "List" }
  | { readonly _tag: "Form"; readonly form: TokenForm }
  | { readonly _tag: "Created"; readonly created: CreatedPersonalToken }

export interface McpPanelProps<E> {
  readonly clients: RemoteHandle<readonly ConnectedClient[], E>
  readonly tokens: RemoteHandle<readonly PersonalToken[], E>
}

/** How to connect an AI app, what is connected, and the personal tokens. */
export const McpPanel = <E,>({ clients, tokens }: McpPanelProps<E>) => {
  const { t } = useI18n()
  const words = t.connections
  const [view, setView] = useState<View>({ _tag: "List" })
  const revoke = useAction()
  const create = useAction()

  if (view._tag === "Created") {
    return (
      <div className="flex flex-col gap-4 py-2">
        <p className="text-callout text-text">{words.secretHint}</p>
        <CopyRow label={view.created.token.name} value={view.created.secret} />
        <Button
          fullWidth
          onClick={() => {
            setView({ _tag: "List" })
          }}
        >
          {words.done}
        </Button>
      </div>
    )
  }

  if (view._tag === "Form") {
    const { form } = view
    const asked = newToken(form)
    const change = (next: TokenForm) => {
      setView({ _tag: "Form", form: next })
    }
    return (
      <form
        className="flex flex-col gap-4 py-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (Option.isNone(asked)) return
          create.act(
            withApi((api) => api.createPersonalToken(asked.value)),
            (created) => {
              setView({ _tag: "Created", created })
              tokens.reload()
            }
          )
        }}
      >
        <TextField
          label={words.tokenName}
          value={form.name}
          onValueChange={(name) => {
            change({ ...form, name })
          }}
          maxLength={80}
          autoComplete="off"
        />
        <ListGroup heading={words.access}>
          {mcpScopes.map((scope) => (
            <ListRow
              key={scope}
              title={words.scopes[scope]}
              trailing={
                <Toggle
                  checked={form.scopes.includes(scope)}
                  label={words.scopes[scope]}
                  onChange={(allowed) => {
                    change(withScope(form, scope, allowed))
                  }}
                />
              }
            />
          ))}
        </ListGroup>
        <SegmentedControl
          label={words.lifetime}
          value={form.lifetime}
          options={lifetimes.map((value) => ({ value, label: words.days(Number(value)) }))}
          onChange={(lifetime) => {
            change({ ...form, lifetime })
          }}
        />
        <ActionFailed failed={create.failed} />
        <Button type="submit" fullWidth disabled={Option.isNone(asked) || create.working}>
          {words.create}
        </Button>
        <Button
          variant="ghost"
          fullWidth
          onClick={() => {
            setView({ _tag: "List" })
          }}
        >
          {words.cancel}
        </Button>
      </form>
    )
  }

  return (
    <div className="flex flex-col gap-5 py-2">
      <div className="flex flex-col gap-3">
        <p className="text-callout text-text-muted">{words.connectHint}</p>
        <CopyRow label={words.address} value={new URL("/mcp", window.location.origin).href} />
      </div>
      <RemoteList
        remote={clients}
        heading={words.apps}
        empty={words.appsEmpty}
        row={(client) => (
          <ListRow
            key={client.id}
            title={client.clientName}
            description={words.appDetail(client.clientHost, DateTime.toDateUtc(client.createdAt))}
            trailing={
              <Button
                variant="danger"
                aria-label={words.disconnectNamed(client.clientName)}
                disabled={revoke.working}
                onClick={() => {
                  revoke.act(
                    withApi((api) => api.revokeMcpClient(client.id)),
                    clients.reload
                  )
                }}
              >
                {words.disconnect}
              </Button>
            }
          />
        )}
      />
      <div className="flex flex-col gap-2">
        <RemoteList
          remote={tokens}
          heading={words.tokens}
          empty={words.tokensEmpty}
          row={(token) => (
            <ListRow
              key={token.id}
              title={token.name}
              description={words.expires(DateTime.toDateUtc(token.expiresAt))}
              trailing={
                <Button
                  variant="danger"
                  aria-label={words.revokeNamed(token.name)}
                  disabled={revoke.working}
                  onClick={() => {
                    revoke.act(
                      withApi((api) => api.revokePersonalToken(token.id)),
                      tokens.reload
                    )
                  }}
                >
                  {words.revoke}
                </Button>
              }
            />
          )}
        />
        <p className="px-4 text-footnote text-text-muted">{words.tokensHint}</p>
        <ActionFailed failed={revoke.failed} />
        <Button
          variant="secondary"
          icon={Plus}
          fullWidth
          onClick={() => {
            setView({ _tag: "Form", form: emptyTokenForm })
          }}
        >
          {words.newToken}
        </Button>
      </div>
    </div>
  )
}
