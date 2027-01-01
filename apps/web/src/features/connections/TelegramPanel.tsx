import type { TelegramAccount } from "@refood/domain"
import { Button, ListRow } from "@refood/ui"
import type { RemoteHandle } from "../../api/useRemote.ts"
import { withApi } from "../../api/WebApi.ts"
import { useI18n } from "../../i18n/I18n.tsx"
import { telegramBotAddress, telegramName } from "./model.ts"
import { ActionFailed, RemoteList, useAction } from "./parts.tsx"

/** Linking starts in the bot; here the Member gets there, sees what is linked and unlinks. */
export const TelegramPanel = <E,>({ accounts }: { readonly accounts: RemoteHandle<readonly TelegramAccount[], E> }) => {
  const { t } = useI18n()
  const words = t.connections
  const unlink = useAction()
  return (
    <div className="flex flex-col gap-5 py-2">
      <div className="flex flex-col gap-3">
        <p className="text-callout text-text-muted">{words.linkHint}</p>
        <a
          href={telegramBotAddress}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-11 items-center justify-center rounded-control bg-primary px-5 text-callout font-medium text-on-primary transition-opacity hover:opacity-90"
        >
          {words.linkTelegram}
        </a>
      </div>
      <RemoteList
        remote={accounts}
        heading={words.accounts}
        empty={words.accountsEmpty}
        row={(account) => (
          <ListRow
            key={account.userId}
            title={account.displayName}
            description={telegramName(account)}
            trailing={
              <Button
                variant="danger"
                aria-label={words.unlinkNamed(telegramName(account))}
                disabled={unlink.working}
                onClick={() => {
                  unlink.act(
                    withApi((api) => api.unlinkTelegram(account.userId)),
                    accounts.reload
                  )
                }}
              >
                {words.unlink}
              </Button>
            }
          />
        )}
      />
      <ActionFailed failed={unlink.failed} />
    </div>
  )
}
