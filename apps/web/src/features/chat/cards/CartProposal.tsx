import type { ChatCardId, ProposedLine } from "@refood/domain"
import { Button, Sheet } from "@refood/ui"
import { Option } from "effect"
import { useState } from "react"
import { useI18n } from "../../../i18n/I18n.tsx"
import { CartProposalLines, CartProposalTotal } from "./CartProposalLines.tsx"
import { totalText } from "./cartLines.ts"
import { actionStyle } from "./Section.tsx"

/** The tap that applies the change, while there is one to make. */
export interface Confirm {
  readonly label: string
  readonly busy: boolean
  readonly onConfirm: () => void
}

const ConfirmButton = ({ confirm: { busy, label, onConfirm } }: { readonly confirm: Confirm }) => (
  <Button variant="secondary" disabled={busy} aria-busy={busy} onClick={onConfirm}>
    {label}
  </Button>
)

/**
 * A proposed cart change: every product and what it comes to, the button that applies it, and a sheet
 * (a dialog on a desktop) with all that is known of each product.
 */
export const CartProposal = ({
  lines,
  cardId,
  confirm
}: {
  readonly lines: readonly ProposedLine[]
  readonly cardId: Option.Option<ChatCardId>
  readonly confirm: Option.Option<Confirm>
}) => {
  const [open, setOpen] = useState(false)
  const close = () => {
    setOpen(false)
  }
  const words = useI18n()
  const { t } = words
  const priced = Option.isSome(totalText(lines, words))
  const weighed = lines.some((line) => Option.exists(line.offer, ({ weighted }) => weighted))
  return (
    <div className="@container flex flex-col gap-3">
      <CartProposalLines lines={lines} cardId={cardId} />
      {/* A change that only removes has no sum, and its card shows no price to date. */}
      {priced ? (
        <div className="border-t border-border pt-2">
          <CartProposalTotal lines={lines} />
          <p className="text-footnote text-text-muted">{t.chat.cart.asOf}</p>
        </div>
      ) : null}
      <div className="flex flex-col gap-1 @md:flex-row @md:items-center @md:gap-4">
        {Option.match(confirm, { onNone: () => null, onSome: (tap) => <ConfirmButton confirm={tap} /> })}
        <button
          type="button"
          aria-haspopup="dialog"
          className={actionStyle}
          onClick={() => {
            setOpen(true)
          }}
        >
          {t.chat.cart.details}
        </button>
      </div>
      <Sheet
        open={open}
        onClose={close}
        title={t.chat.cart.title}
        closeLabel={t.close}
        wide
        footer={
          <div className="@container">
            <div className="flex flex-col gap-3 @lg:flex-row @lg:items-center @lg:justify-between">
              <div className="@lg:min-w-64">
                <CartProposalTotal lines={lines} />
              </div>
              {Option.match(confirm, {
                onNone: () => null,
                onSome: (tap) => (
                  <ConfirmButton
                    confirm={{
                      ...tap,
                      onConfirm: () => {
                        close()
                        tap.onConfirm()
                      }
                    }}
                  />
                )
              })}
            </div>
          </div>
        }
      >
        <div className="flex flex-col gap-3">
          <CartProposalLines lines={lines} cardId={cardId} detailed />
          <div className="border-t border-border pt-2 text-footnote text-text-muted">
            <p>{priced ? t.chat.cart.priceNote : t.chat.cart.asOf}</p>
            {weighed ? <p>{t.chat.cart.weighedNote}</p> : null}
          </div>
        </div>
      </Sheet>
    </div>
  )
}
