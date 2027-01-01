import { Button, Composer, RotateCcw, Skeleton, UserMessage } from "@refood/ui"
import { useSyncExternalStore } from "react"
import { useI18n } from "../../i18n/I18n.tsx"
import { ImportSheet } from "./ImportSheet.tsx"
import { TurnView } from "./TurnView.tsx"
import type { ChatView } from "./useChatView.ts"

/** What was said in the open thread, with its loading and failed states. */
export const Transcript = ({ view }: { readonly view: ChatView }) => {
  const { t, locale } = useI18n()
  const { history, conversation, threadId, open, retry, streaming } = view.session
  return (
    <>
      {/* Says once that the chef is at work; the changing lines are not announced. */}
      <p role="status" className="sr-only">
        {streaming ? t.chat.thinking.announce : ""}
      </p>
      {history === "loading" ? (
        <div role="status" aria-label={t.loading} className="flex flex-col gap-3">
          <Skeleton className="h-10 w-2/3 self-end rounded-tall" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-4/5" />
        </div>
      ) : null}
      {history === "failed" && threadId !== undefined ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-10 dense:my-auto">
          <p className="text-callout text-danger">{t.chat.historyFailed}</p>
          <Button
            variant="secondary"
            icon={RotateCcw}
            onClick={() => {
              open(threadId)
            }}
          >
            {t.tryAgain}
          </Button>
        </div>
      ) : null}
      {conversation.map((entry, index) => (
        <div key={entry.key} id={`chat-entry-${String(entry.key)}`} className="scroll-mt-20 dense:scroll-mt-4">
          {entry._tag === "Member" ? (
            <div className="flex flex-col gap-2">
              <UserMessage text={entry.text} />
              {entry.delivery === "failed" ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <p role="alert" className="text-footnote text-danger">
                    {t.chat.notSent}
                  </p>
                  <Button
                    variant="secondary"
                    icon={RotateCcw}
                    disabled={streaming}
                    onClick={() => {
                      retry(entry.key, entry.text, locale)
                    }}
                  >
                    {t.chat.retry}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <TurnView turnKey={entry.key} turn={entry.turn} latest={index === conversation.length - 1} />
          )}
        </div>
      ))}
    </>
  )
}

/** The composer, or why there is none. */
export const ChatInput = ({ view }: { readonly view: ChatView }) => {
  const { t } = useI18n()
  const { drafts } = view.session
  const draft = useSyncExternalStore(drafts.subscribe, () => drafts.read(view.draftKey))
  return view.readOnly ? (
    <p className="glass glass-rim nest-control-1.5 px-4 py-3 text-center text-footnote text-text-muted shadow-floating">
      {t.chat.readOnly}
    </p>
  ) : (
    <Composer
      value={draft}
      onValueChange={(text) => {
        drafts.write(view.draftKey, text)
      }}
      onSend={view.send}
      label={t.chat.composerLabel}
      placeholder={t.chat.composerPlaceholder}
      sendLabel={t.chat.send}
      attachLabel={t.chat.attach}
      onAttach={() => {
        view.setImporting(true)
      }}
      streaming={view.session.streaming}
      stopLabel={t.chat.stop}
      onStop={view.session.stop}
    />
  )
}

export const ChatImport = ({ view }: { readonly view: ChatView }) => (
  <ImportSheet
    open={view.importing && !view.readOnly}
    onClose={() => {
      view.setImporting(false)
    }}
    onImport={(message) => {
      view.setImporting(false)
      view.send(message)
    }}
    onStarted={view.startedImport}
  />
)
