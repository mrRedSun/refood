import { Button, Check, Copy, RotateCcw, Sheet, Skeleton } from "@refood/ui"
import { DateTime } from "effect"
import { useState } from "react"
import { useI18n } from "../i18n/I18n.tsx"
import type { InviteSheet } from "./household.ts"

export interface InviteSheetViewProps {
  readonly sheet: InviteSheet
  readonly householdName: string
  readonly onRetry: () => void
  readonly onClose: () => void
}

/** A new single-use invite link, shown once, with a way to copy it. */
export const InviteSheetView = ({ sheet, householdName, onRetry, onClose }: InviteSheetViewProps) => {
  const { t } = useI18n()
  const { status } = sheet
  // Feedback stays inside the sheet: the page behind it, toast included, is inert while it is open.
  const [copied, setCopied] = useState<{ readonly url: string; readonly ok: boolean } | undefined>(undefined)

  const copy = (url: string) => {
    // Inside `then`, so a page without a clipboard (an insecure origin) fails like a refused write.
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(url))
      .then(
        () => {
          setCopied({ url, ok: true })
        },
        () => {
          setCopied({ url, ok: false })
        }
      )
  }

  return (
    <Sheet
      open={sheet.open}
      onClose={onClose}
      title={t.profile.inviteTitle(householdName)}
      closeLabel={t.close}
      {...(status._tag === "Ready"
        ? {
            footer: (
              <Button
                size="lg"
                fullWidth
                icon={copied?.url === status.created.url && copied.ok ? Check : Copy}
                onClick={() => {
                  copy(status.created.url)
                }}
              >
                {copied?.url === status.created.url && copied.ok ? t.profile.linkCopied : t.profile.copyLink}
              </Button>
            )
          }
        : {})}
    >
      {status._tag === "Creating" ? (
        <div role="status" className="flex flex-col gap-3 py-2">
          <span className="sr-only">{t.loading}</span>
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-12 w-full rounded-md" />
        </div>
      ) : status._tag === "Failed" ? (
        <div className="flex flex-col items-start gap-4 py-2">
          <p className="text-callout text-text-muted">{t.profile.inviteFailed}</p>
          <Button variant="secondary" icon={RotateCcw} onClick={onRetry}>
            {t.tryAgain}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-4 py-2">
          <p className="text-callout text-text-muted">
            {t.profile.inviteHint(householdName, DateTime.toDateUtc(status.created.invite.expiresAt))}
          </p>
          <div className="flex flex-col gap-1.5">
            <span className="text-footnote font-medium text-text-muted">{t.profile.inviteLink}</span>
            <p className="select-all break-all rounded-md bg-surface-muted px-3.5 py-3 font-mono text-footnote text-text">
              {status.created.url}
            </p>
          </div>
          <p
            role="status"
            className={copied?.ok === false ? "text-footnote text-danger" : "text-footnote text-text-muted"}
          >
            {copied?.url !== status.created.url ? "" : copied.ok ? t.profile.linkCopied : t.profile.copyFailed}
          </p>
        </div>
      )}
    </Sheet>
  )
}
